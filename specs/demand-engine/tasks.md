# Tasks: Two-Graph Aviation Demand Engine

Status values: `pending` | `in_progress` | `split` | `done`

## T1: Demand Engine Types, Era Defaults & Input Validation

- **Status:** `done`
- **Scope:** `src/engine/demand/types.ts`, `src/engine/demand/config.ts`, `src/engine/demand/validate.ts`, `src/engine/index.ts`, `tests/engine/demand/validate.test.ts`.
- **Covers:** R1, R2, AC1
- **Done When:** Complete immutable domain, stage-helper, and `DemandSnapshot` types, `TURN_DURATION_MINUTES`, `CABIN_RANK`, `DEFAULT_ERA_CONFIG`, and `validateDemandInput` reject all malformed inputs with calm US English messages, preserve immutability, pass unit tests, and keep all quality gates green (`>= 90%` line/branch coverage on `src/engine/**`).
- **Handoff Notes:** Added immutable domain/stage/snapshot types (`types.ts`), frozen constants + `compareUtf16` (`config.ts`), and `validateDemandInput` with explicit `EraConfig` merging and defensive cloning (`validate.ts`), all re-exported via `src/engine/index.ts`. Verified with 19 unit/adversarial tests at 100% coverage on `src/engine/**`.

## T2: Geography Helpers & Supply-Independent OD Potential Demand (Phase 1)

- **Status:** `done`
- **Scope:** `src/engine/demand/geo.ts`, `src/engine/demand/potential.ts`, `src/engine/index.ts`, `tests/engine/demand/potential.test.ts`.
- **Covers:** R3, AC2
- **Done When:** `computeDistanceKm` (handling identical and antimeridian coordinates as `0` km) and `computeOdPotentialDemand` compute supply-independent Point-of-Sale potential demand per `(originRegion, destinationRegion)`, 4 segment splits summing to `1.0` (including zero-index fallback), and `round_trip`/`one_way` splits with bilateral affinity and seasonality support; unit tests and all quality gates pass.
- **Handoff Notes:** Added Haversine `computeDistanceKm` (`geo.ts`) and supply-independent gravity + 4-segment / trip-type `computeOdPotentialDemand` (`potential.ts`), re-exported via `src/engine/index.ts`. Verified with 17 unit/property tests at 100% coverage on `src/engine/**`.

## T3: Reachability & Pruned Physical Path Discovery (Phase 2a)

- **Status:** `done`
- **Scope:** `src/engine/demand/paths.ts`, `src/engine/index.ts`, `tests/engine/demand/paths.test.ts`.
- **Covers:** R4 (Phase 2a), AC3 (physical pathfinding & pure hubs)
- **Done When:** `discoverPhysicalPaths` builds active airport-to-airport adjacency (supporting pure airside connecting hubs with zero `GroundBridge`s), skips unreachable region pairs, enforces cycle-free paths, era stop limits (direct/1-stop, 2-stop only for ultra-remote/early eras), online/alliance transfer rules, frequency-derived layover minutes, and circuity/elapsed-time caps; unit tests and all quality gates pass.
- **Handoff Notes:** Added `discoverPhysicalPaths` (`paths.ts`) supporting pure airside hubs, reachability-first pruning, era stop caps, alliance/online transfers, layover minutes, and circuity/elapsed caps, re-exported via `src/engine/index.ts`. Verified with 25 tests (including 30-world brute-force oracle equivalence) at 99.0% lines / 97.2% branches.

## T4: Canonical Mixed-Cabin Expansion, Round-Trip Pairing & Capping (Phase 2b)

- **Status:** `done`
- **Scope:** `src/engine/demand/itineraries.ts`, `src/engine/index.ts`, `tests/engine/demand/itineraries.test.ts`.
- **Covers:** R4 (Phase 2b), AC3 (mixed-cabin & round-trip pairing)
- **Done When:** `buildCandidateItineraries` performs segment-independent 4-tier canonical mixed-cabin expansion with exact sum-of-legs fares and `Math.max(1, legFlightDistanceKm)`-weighted quality (co-located airport safe), pairs flight-edge-disjoint same-airline/alliance round-trips per target cabin tier _before_ deduplication (supporting asymmetric all-Economy returns paired with outbound Business/First and blocking same-edge shared-catchment loops), excludes one-way-only carriers from round-trip pools, generates canonical `itineraryKey`s, and enforces deterministic `MAX_CANDIDATES_PER_CARRIER_CABIN` capping; unit tests and all quality gates pass.
- **Handoff Notes:** Added `buildCandidateItineraries` (`itineraries.ts`) implementing 4-tier mixed-cabin expansion, pre-dedup flight-edge-disjoint round-trip pairing, distance-weighted metrics safe at `0` km, canonical `itineraryKey`s, and `MAX_CANDIDATES_PER_CARRIER_CABIN` capping, re-exported via `src/engine/index.ts`. Verified with 17 tests (including a 25-world specification oracle & permutation invariance sweep) at 99.0% lines / 97.3% branches.

## T5: Ordered Brand Awareness Gate & Nested Logit Choice (Phases 3–4)

- **Status:** `done`
- **Scope:** `src/engine/demand/choice.ts`, `src/engine/index.ts`, `tests/engine/demand/choice.test.ts`.
- **Covers:** R5, R6, AC4, AC5
- **Done When:** `evaluateSegmentChoices` implements $O(k)$ ordered awareness stratification with OTA era relaxation and unfamiliarity friction, per-direction normalized utilities, segment-specific `DO_NOT_FLY` with bilateral rail override (`railCompetitionFactor: 0`), 4-level log-sum-exp stabilized McFadden GEV Nested Logit, and guarded `effectiveCutoff` pruning; unit tests verify No Winner-Take-All, No Clone-Flight Exploit, No Monopoly Price Gouging, No Ghost Leakage (including fragmented-market guard), awareness ceilings, and `IV_fly` stimulation, with all quality gates passing.
- **Handoff Notes:** Added `evaluateSegmentChoices` (`choice.ts`, re-exported via `src/engine/index.ts`) plus internal `buildAwarenessStrata` and `evaluateVisibleStratumChoices` helpers for `T6` spillover passes, with overflow-clamped utilities (`[-1e6, 1e6]`) and bitwise leaf sorting. Verified with 22 unit/adversarial tests at 99.5% lines / 93.4% branches.

## T6: Coupled Bottleneck Spillover & Flow-Conserving Integer Settlement (Phase 5)

- **Status:** `done`
- **Scope:** `src/engine/demand/spillover.ts`, `src/engine/index.ts`, `tests/engine/demand/spillover.test.ts`.
- **Covers:** R7, AC6
- **Done When:** `allocateCapacityWithSpillover` resolves shared `(flightEdgeId, cabin)` pools using inner tightest-bottleneck proportional rationing (eliminating phantom spill on unsaturated legs, unconditionally saturating tightest bottlenecks and exact-fill legs `<= 1e-9` to prevent negative `rMin`/zombie capacity, and releasing paired-leg capacity automatically), tracks non-double-counted bottleneck spill, routes post-cap residual spill to `DO_NOT_FLY`, and executes 1-ULP-clamped per-pool-budgeted constrained largest-remainder integer settlement preserving round-trip/connecting integrity, `<= seatsOffered`, and `<= poolContinuousCommitted`; unit tests and all quality gates pass.
- **Handoff Notes:** Added `allocateCapacityWithSpillover` (`spillover.ts`, re-exported via `src/engine/index.ts`) plus internal `formatLegCabinKey`, with inner tightest-bottleneck rationing, bit-exact unconstrained `spilledDemand === 0`, prototype-safe `toSortedRecord`, and permutation-invariant UTF-16 largest-remainder settlement. Verified with 23 unit/adversarial tests at 100% lines / 91.7% branches.

## T7: Turn Orchestrator (`resolveDemandTurn`), UI-Ready `DemandSnapshot` & Invariant Suite

- **Status:** `done`
- **Scope:** `src/engine/demand/resolve.ts`, `src/engine/index.ts`, `tests/engine/demand/resolve.test.ts`, `tests/engine/demand/invariants.test.ts`.
- **Covers:** R1, R8, AC5, AC6, AC7, AC8
- **Done When:** `resolveDemandTurn` orchestrates Phases 1–5 into the sorted, plain-JSON UI-ready `DemandSnapshot` (flight-cabin metrics with exact integer revenue and `localPassengers`/`connectingPassengers`, OD market breakdowns with non-double-counted `spilledDemand`, `regionAirlines` summaries, `totalSystemPotentialDemand` + `reachablePotentialDemand` conservation), passes all 6 core invariant tests, asymmetric round-trip/one-way load tests, and a 25-region / 35-airport / 120-edge multi-hub determinism & scale test (`< 1500 ms` under `v8` coverage) at `>= 90%` line/branch coverage on `src/engine/**`, with every repo quality gate (`lint`, `format:check`, `typecheck`, `test`, `build`, `check:size`, `test:e2e`) exiting `0`.
- **Handoff Notes:** Added `resolveDemandTurn` (`resolve.ts`, re-exported via `src/engine/index.ts`) assembling the sorted, plain-JSON `DemandSnapshot` across Phases 1–5, plus 11 unit/adversarial tests (`resolve.test.ts`) and 8 end-to-end invariant & 25-region/35-airport/120-edge scale tests (`invariants.test.ts`) at 97.4% lines / 90.0% branches.
