# Decisions: Two-Graph Aviation Demand Engine

## D1: Supply-Independent Phase 1 + Inclusive-Value Stimulation

- **Context:** Computing fare/non-stop demand stimulation in Phase 1 requires route data discovered in Phase 2 and risks double-counting price elasticity alongside the `DO_NOT_FLY` choice.
- **Decision:** Keep Phase 1 purely supply-independent (potential travel market from regional demographics, wealth, affinity, seasonality, and distance) and drive all supply-induced demand through the top-level `Fly` vs. `DO_NOT_FLY` Nested Logit inclusive value (`IV_fly`).
- **Alternatives Rejected:** Separate Phase 1 elasticity multiplier before pathfinding (circular dependency on Phase 2 and double-counted elasticity).
- **Trade-offs:** Long-term structural tourism growth from sustained cheap air service is deferred to inter-turn macro updates outside this turn-resolution kernel.

## D2: Point-of-Sale Round-Trip + One-Way Split & Per-Direction Utility Normalization

- **Context:** Filtering directed `A -> B` demand solely by `A`'s brand awareness strands round-trip travelers on return flights where `B` has low awareness, while summing outbound + return cost/time directly in logit utility would unfairly penalize round-trips by 2x relative to `DO_NOT_FLY`.
- **Decision:** Model independent Point-of-Sale pools for `A`-residents and `B`-residents, split by segment into coupled `round_trip` itineraries (paired by same airline/alliance, flight-edge-disjointness, and target cabin tier _before_ cross-tier deduplication) and independent `one_way` itineraries, normalizing round-trip cost, elapsed time, stops, and reliability to a per-direction basis inside Phase 4 utility.
- **Alternatives Rejected:** Pure one-way legs with blended awareness (cannot model coupled round-trip availability); 100% round-trip demand (forces symmetric leg loads on point-to-point routes); unnormalized 2x round-trip utility (artificially drives round-trips into `DO_NOT_FLY`).
- **Trade-offs:** Pairing outbound and return candidates before deduplication adds a small lookup step in Phase 2b, bounded cleanly by picking the single best compatible return per outbound candidate.

## D3: Turn-Aggregated Cabin Supply (`seatsOffered`), Canonical Mixed-Cabin Selection & Sum-of-Legs Pricing

- **Context:** Airlines may operate mixed aircraft types on the same corridor within a 30-day turn (`TURN_DURATION_MINUTES = 43_200`), 4 cabin tiers across multi-leg connections create up to $4^3 = 64$ cabin tuples, and discounted through-fares introduce leg-revenue proration drift.
- **Decision:** Model `CabinOffer.seatsOffered` directly as total seats offered in that cabin across the 30-day turn (decoupled from per-departure aircraft sizing while keeping `frequencyPerTurn` for S-curve and layover wait), expand each physical path by at most 4 target cabin tiers (highest available cabin `<= target`, else lowest available), and price every connecting and round-trip itinerary as the exact sum of its selected leg cabin fares.
- **Alternatives Rejected:** Per-departure `seatCapacity * frequencyPerTurn` (blocks mixed-fleet corridor aggregation); full Cartesian cabin combinations (combinatorial bloat); discounted through-fare multipliers with distance proration (integer rounding drift in leg revenue).
- **Trade-offs:** Connecting fares on corridors with direct flights remain naturally less price-competitive than non-stops unless direct flights spill or charge a premium, matching the simpler v1 pricing contract.

## D4: Ordered $O(k)$ Brand Awareness Stratification

- **Context:** Partitioning travelers across all subsets of $k$ competing carriers' awareness takes $O(2^k)$ evaluations per OD pair and segment, which does not scale in a browser.
- **Decision:** Sort competing carriers on an OD pair descending by effective home-region awareness (including OTA era floor relaxation for price-sensitive segments) to form at most $k+1$ nested visibility strata.
- **Alternatives Rejected:** Full power-set independence ($O(2^k)$ blowup); simple logit multiplier without stratification (allows a monopoly with 40% awareness to exceed 40% share when utility is high).
- **Trade-offs:** Assumes travelers aware of a smaller carrier are also aware of higher-awareness incumbents on the same corridor—a realistic approximation that preserves exact awareness ceilings in linear time.

## D5: Inner Tightest-Bottleneck Rationing & Pool-Budgeted Constrained Integer Settlement

- **Context:** Naïve single-pass synchronous rationing throttles local passengers on unsaturated trunk legs whenever a connecting feeder overflows, and unconstrained largest-remainder rounding can board more integer passengers than continuous demand when aircraft have spare seats.
- **Decision:** Inside each spillover pass, iteratively resolve, zero-clamp, and unconditionally saturate the tightest overflowing `(flightEdge, cabin)` bottleneck(s) (plus any post-commit leg with `remCap <= 1e-9`) so non-saturated legs commit `100%` of their remaining local demand with zero phantom spill or negative Pass 2 capacity; compute `odMarkets.spilledDemand` as like-for-like `max(0, unconstrainedPass1FlyDemand - continuousCommittedFlyDemand) + capBlockedIntegerRemainders`; and execute integer settlement with a 1-ULP-clamped per-pool remainder budget `max(0, min(floor(poolPotentialDemand), floor(poolContinuousCommitted)) - sum(floor(itinCommitted)))` constrained by `usedSeats[l, c] + 1 <= seatsOffered[l, c]`.
- **Alternatives Rejected:** Single-step simultaneous `min(remCap/load)` rationing (causes phantom spill and `DO_NOT_FLY` loss on half-empty trunk legs); unbounded largest-remainder rounding (over-boards tiny fractional itineraries on sparse routes).
- **Trade-offs:** Any ungranted fractional remainder due to multi-leg integer packing is explicitly folded into `doNotFlyDemand` so `reachablePotentialDemand === totalBoardedTrips + totalDoNotFlyDemand` holds cleanly.
