# Decisions: Aircraft Purchasing, Parametric Cabins & Cargo-Capable Fleet Operations

## D1: Model Every Purchased Plane as a Discrete `AirframeInstance`

- **Context:** Aggregate per-model fleet counts (`{ modelId, count }`) are simpler initially, but future features require a used-aircraft market, leasing, per-tail age/flight-hour maintenance, and depreciation.
- **Decision:** Store every purchased aircraft as an individual `AirframeInstance` record (`airframeId`, `modelId`, `ownerId`, `ownershipType: 'owned'`, `status`, `orderTurn`, `deliveryTurn`, `ageTurns`, `flightHours`, `condition`, `cabinTemplateId`) inside `SimulationState.fleet`, with deterministic sequential `airframeId` allocation via `FleetState.nextAirframeSeq`.
- **Alternatives Rejected:** Storing aggregate model counts per airline or generating non-deterministic UUIDs.
- **Trade-offs:** Slightly larger save payload per plane (~150 bytes each), bounded by `MAX_FLEET_AIRFRAMES = 5_000`, while enabling resale and leasing later without rewriting fleet or route logic.

## D2: Reusable `CabinTemplate`s Per `(airlineId, modelId)` Instead of Per-Tail Layouts

- **Context:** Players want granular control over cabin splits, abreast configurations (`3-3-3` vs. `2-4-2`), pitch, seat type, and installed cabin hardware (`wifi`, `power`, `ife`), without configuring hundreds of individual airframes or coupling aircraft interiors to route-dependent onboard service (meals, amenity kits, beverages).
- **Decision:** Store named `CabinTemplate`s per `(airlineId, modelId)` containing physical cabin layout and installed hardware amenities (`wifi`, `power`, `ife`) only, and link passenger/combi airframes via `cabinTemplateId` (auto-binding or creating a valid default template on purchase; `null` for dedicated freighters). Defer route-level onboard cabin service to a separate route-service feature.
- **Alternatives Rejected:** Copying inline cabin configurations onto every `AirframeInstance`, or bundling route-dependent onboard service (such as meals) into hardware `CabinTemplate`s.
- **Trade-offs:** Players can create multiple hardware templates per model (e.g., high-density domestic vs. long-haul premium) and reuse them cleanly across routes, while route cabin service stays cleanly decoupled for a future feature.

## D3: Parametric Usable-Width Fuselage Geometry Instead of Preset Cabin Tiers

- **Context:** Preset tiers hide the real trade-off between `3-3-3` vs. `2-4-2` widebody seating, narrowbody 6-abreast physical limits, and seat pitch vs. certified exit limits.
- **Decision:** Store physical usable fuselage dimensions (`cabinLengthIn`, `cabinWidthIn` as usable interior seat+aisle width, `aisleCount`, `aisleWidthIn`, `galleyLavLengthIn`, `maxExitLimit`) on `AircraftModelSeed` and compute `seatWidthIn`, `rows`, `seats`, and `CabinOffer.quality` deterministically in `src/engine/fleet/cabin.ts`.
- **Alternatives Rejected:** Hardcoded seat-count lookup tables or preset multipliers.
- **Trade-offs:** Requires calibrated geometry figures in `aircraft-models.json` and clear validation messages, but makes abreast layout and pitch choices mechanically meaningful.

## D4: Sibling `src/engine/cargo/` Resolver Instead of Modifying `src/engine/demand/`

- **Context:** Passenger planes carry belly cargo and dedicated freighters carry cargo only, whereas `src/engine/demand/` is calibrated around 4 passenger segments (`budget`, `leisure`, `business`, `first`), Nested Logit choice, and 4 `CabinClass` offers with golden Turn 0 / 5 / 11 snapshots.
- **Decision:** Leave `src/engine/demand/` completely untouched and implement a pure sibling `src/engine/cargo/` resolver (`resolveCargoTurn`) consuming `ResolvedWorld` and direct `CargoEdge`s (both freighters and passenger belly capacity with payload-range tapering).
- **Alternatives Rejected:** Extending `CabinClass` with a `'cargo'` rank inside `src/engine/demand/`.
- **Trade-offs:** Two pure resolvers run per turn, with zero risk of regressing passenger demand invariants or golden snapshots while keeping cargo formulas cleanly isolated.

## D5: Country-to-Regulatory-Authority Mapping with ICAO Default Recognition

- **Context:** Aircraft certification restrictions (e.g., a CAAC-only aircraft unable to operate US/EU routes) should not rely on brittle per-model country blacklists.
- **Decision:** Map ISO-2 `countryCode` to a `RegulatoryAuthority` (`FAA`, `EASA`, `UK_CAA`, `CAAC`, `ANAC`, `JCAB`, `DEFAULT`), requiring explicit certification for major authorities and accepting `'FAA'`, `'EASA'`, or `'DEFAULT'` for `'DEFAULT'` jurisdictions.
- **Alternatives Rejected:** Hardcoding per-country bans on individual aircraft model IDs.
- **Trade-offs:** Clean and extensible; future timeline events or campaign deltas can grant new certifications without changing restriction logic.

## D6: Optional `FleetTurnContext` on `advanceTurn` and In-Place Persistence v2

- **Context:** `advanceTurn(state)` is called with 1 argument across existing engine, persistence, and UI tests, and no player save files exist yet at `CURRENT_SCHEMA_VERSION = 2`.
- **Decision:** Keep `advanceTurn(state, fleetContext?)` backward-compatible for 1-argument callers while advancing `state.fleet` immutably via `advanceFleetTurn` when `fleetContext` is supplied, and extend `simulationStateSchema` in place at `CURRENT_SCHEMA_VERSION = 2` without adding dead migration code.
- **Alternatives Rejected:** Breaking `advanceTurn` to require a world catalog argument everywhere, or bumping to schema version 3 with an unused v2→v3 migration.
- **Trade-offs:** Callers that simulate active fleets pass `fleetContext`, while existing simulation-seed tests remain untouched and save validation stays lean.
