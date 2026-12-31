# Spec: Aircraft Purchasing, Parametric Cabins & Cargo-Capable Fleet Operations

Feature Slug: `aircraft-purchasing`
Depends On: `specs/demand-engine/`, `specs/static-world-data/`, `specs/multi-era-scaling-corridors/`

## Goal

Introduce manufacturer-direct aircraft purchasing, backlog-driven delivery queues, parametric cabin configuration (user-defined cabin splits, abreast layouts, pitch, seat type, and amenities with engine-computed seat counts and passenger quality), operational/regulatory route restrictions (runway length, range, and authority certifications), airframe lifecycle economics (operating costs, lifespan, and market-value depreciation), and unified passenger/belly-cargo/freighter route support—while keeping `src/engine/demand/` untouched and modeling airframes as discrete owned instances so a future secondary market and leasing system can drop in without rewriting fleet or route logic.

## Non-Goals

- Populating the full historical or global catalog of aircraft models (only 4 representative 2026-in-production base models across narrowbody, widebody, dedicated cargo, and regional-certification classes ship as reusable seed data here).
- UI screens and interaction flows for aircraft purchasing, cabin configuration, and fleet/route assignment (covered in a separate UI specification).
- Persistence save-file migration or schema version bump (`CURRENT_SCHEMA_VERSION = 2` is updated in place since no player save files exist yet).
- Used-aircraft secondary market, aircraft leasing, or player/AI airframe resale transactions (only the `AirframeInstance` ownership model, `marketValue` depreciation tracking, and `ownershipType` seam ship here).
- Dynamic airline finance, cash ledger, loans, or bankruptcy systems beyond optional available-cash validation on order placement and per-turn operating-cost reporting.
- AI competitor purchasing behavior (only the shared manufacturer backlog queue and pure engine commands ship here; AI purchasing heuristics are a separate feature).
- Modifying `src/engine/demand/` algorithms, nested logit parameters, or `DemandEngineInput` core contracts.
- Multi-stop cargo connecting itineraries (cargo allocation in this feature resolves direct active airport-pair legs only).
- Route-level onboard cabin service (meals, travel/amenity kits, beverage tiers), which belongs to a dedicated route-service feature; `CabinAmenities` here covers installed aircraft cabin hardware (`wifi`, `power`, `ife`) only.
- 3D aircraft livery editor or animated aircraft models on the globe.

## Requirements

- **R1 (Architectural Boundaries, ESLint Rules & Coverage Gates):**
  - Keep `src/engine/demand/` completely untouched.
  - Add pure engine modules under `src/engine/fleet/` and `src/engine/cargo/`, re-exported via `src/engine/index.ts`, adhering to `src/engine/**` ESLint rules (`globals: {}`, zero `as` casts via `consistent-type-assertions: never`, `prefer-readonly-parameter-types`, `no-param-reassign`, `switch-exhaustiveness-check`, zero source comments, UTF-16 ordering via `compareUtf16`) and `>= 90%` per-file lines/branches coverage in `vitest.config.ts`.
  - Keep `src/data/` strictly a pure tabular codec and loader layer for `manufacturers.json` and `aircraft-models.json` (zero game rules in `src/data/`; zero `@/data/*` imports in `src/engine/**`, `src/persistence/**`, or `src/renderer/**`).
  - Keep `src/renderer/` strictly decoupled from `src/data/`, consuming only `@/engine` types (`ResolvedWorld`, `DemandSnapshot`, `CargoSnapshot`).

- **R2 (Static Aircraft & Manufacturer Catalog — `src/engine/fleet/types.ts`, `src/engine/world/`, `src/data/`, `public/data/world/`):**
  - Define catalog types in `src/engine/fleet/types.ts` and attach `manufacturers: readonly ManufacturerSeed[]` and `aircraftModels: readonly AircraftModelSeed[]` to `WorldSeed` (and `manufacturersById`, `aircraftModelsById` maps to `ResolvedWorld` in `src/engine/world/resolve.ts`, skipping `FORBIDDEN_RECORD_KEYS`).
  - Add two tabular JSON files in `{ schemaVersion: 1, table, columns, rows }` format, sorted by `compareUtf16` on `id`, referenced in `public/data/manifest.json` (`worldFiles.manufacturers`, `worldFiles.aircraftModels`), fetched by `src/data/fetchDataset.ts`, loaded by `tests/helpers/loadDiskDataset.ts`, and validated in `scripts/check-bundle-size.mjs` (`REQUIRED_WORLD_FILE_KEYS`):
    - `manufacturers.json` (`table: 'manufacturers'`, PK `id`): `id` (`ENTITY_ID_PATTERN`), `name` (non-empty), `countryCode` (`COUNTRY_CODE_PATTERN`), `foundedYear` (integer `[1850, 2200]`), `closedYear` (nullable integer `[foundedYear, 2200]`).
    - `aircraft-models.json` (`table: 'aircraft_models'`, PK `id`):
      - **Identity & Era:** `id` (`ENTITY_ID_PATTERN`), `manufacturerId` (FK into `manufacturers`), `family` (non-empty), `name` (non-empty), `role` (`'passenger' | 'freighter' | 'combi'`), `launchYear` (integer `[1900, 2200]`), `endOfProductionYear` (nullable integer `[launchYear, 2200]`).
      - **Performance & Restrictions:** `cruiseSpeedKts` (`> 0`), `rangeKm` (`> 0`), `minRunwayFt` (integer `>= 1`), `certifications` (pipe-delimited non-empty unique `RegulatoryAuthority` tokens from `'FAA' | 'EASA' | 'CAAC' | 'ANAC' | 'UK_CAA' | 'JCAB' | 'DEFAULT'`, decoded to `readonly RegulatoryAuthority[]` sorted by `compareUtf16`; `encodeWorldSeed` rejects empty or duplicate arrays and serializes tokens sorted by `compareUtf16` joined by `'|'`).
      - **Fuselage Geometry & Cargo:** `cabinLengthIn` (`>= 0`), `cabinWidthIn` (usable interior seat+aisle width in inches, `>= 0`), `aisleCount` (`0 | 1 | 2`), `aisleWidthIn` (`>= 0`), `galleyLavLengthIn` (`>= 0`), `maxExitLimit` (integer `>= 0`), `bellyCargoTons` (`>= 0`), `totalCargoTons` (`>= 0`).
        - Role invariants enforced on decode/encode:
          - `'freighter'`: `maxExitLimit === 0`, `aisleCount === 0`, `bellyCargoTons === 0`, `totalCargoTons > 0`.
          - `'passenger'`: `maxExitLimit >= 1`, `cabinLengthIn > galleyLavLengthIn`, `cabinWidthIn > aisleCount * aisleWidthIn`, `totalCargoTons === bellyCargoTons`.
          - `'combi'`: `maxExitLimit >= 1`, `cabinLengthIn > galleyLavLengthIn`, `cabinWidthIn > aisleCount * aisleWidthIn`, `totalCargoTons >= bellyCargoTons`, `totalCargoTons > 0`.
      - **Economics & Production:** `listPrice` (`> 0`), `fuelBurnPerHour` (kg/hr, `> 0`), `baseMaintenancePerTurn` (`>= 0`), `baseMaintenancePerFlightHour` (`>= 0`), `expectedLifespanTurns` (integer `>= 1`), `baseLeadTurns` (integer `>= 1`), `monthlyProductionRate` (`> 0`).
  - Seed `public/data/world/manufacturers.json` (`airbus`, `boeing`, `comac`) and `public/data/world/aircraft-models.json` with 4 representative 2026-in-production base models: `a320neo` (narrowbody passenger, multi-authority), `b787_9` (widebody passenger, multi-authority), `b777f` (dedicated freighter, multi-authority), and `c919` (narrowbody passenger, `CAAC`-only certification).
  - Extend `src/data/codecs.ts` (`WorldFileMap`, `RawWorldFiles`, `EncodedWorldFiles`, `decodeWorldSeed`, `encodeWorldSeed`) with lossless bidirectional encoding/decoding, duplicate-ID rejection, foreign-key validation, and calm error messages.

- **R3 (Parametric Cabin Geometry Calculator & Quality — `src/engine/fleet/config.ts`, `src/engine/fleet/cabin.ts`):**
  - Players define reusable `CabinTemplate`s per `(airlineId, modelId)`:
    - `{ templateId, airlineId, modelId, name, sections: readonly CabinSectionConfig[] }`.
  - Each `CabinSectionConfig` specifies:
    - `cabin: CabinClass` (`'economy' | 'premium_economy' | 'business' | 'first'`, unique per template)
    - `lengthShare: number` (`> 0`, sum across sections `<= 1.0 + 1e-9`)
    - `abreastLayout: string` (matches `/^[1-9]\d*(?:-[1-9]\d*)*$/`; dash-separated block count must equal `model.aisleCount + 1`)
    - `pitchIn: number` (`> 0`)
    - `seatType: 'standard' | 'recliner' | 'angle_flat' | 'lie_flat' | 'suite'`
    - `amenities: { wifi: boolean; power: boolean; ife: boolean }` (installed aircraft cabin hardware only)
  - Minimum bounds in `src/engine/fleet/config.ts`:
    - `MIN_SEAT_WIDTH_BY_CABIN`: `{ economy: 16.5, premium_economy: 18.0, business: 20.0, first: 22.0 }` (inches).
    - `MIN_PITCH_BY_CABIN`: `{ economy: 28, premium_economy: 35, business: 44, first: 60 }` (inches).
  - **Pure Layout Calculator (`calculateCabinLayout(model, sections)`):**
    - Reject `'freighter'` models (`model.role === 'freighter'`) and empty `sections` with calm validation errors.
    - Reject duplicate `cabin` entries, non-positive/non-finite `lengthShare`, `sum(lengthShare) > 1.0 + 1e-9`, malformed `abreastLayout`, or `blocks.length !== model.aisleCount + 1`.
    - `usableLengthIn = Math.max(0, model.cabinLengthIn - model.galleyLavLengthIn)`.
    - For each section:
      - `seatsPerRow = sum(blocks)`.
      - `seatWidthIn = (model.cabinWidthIn - model.aisleCount * model.aisleWidthIn) / seatsPerRow`.
      - Validate `seatWidthIn + 1e-9 >= MIN_SEAT_WIDTH_BY_CABIN[cabin]` and `pitchIn + 1e-9 >= MIN_PITCH_BY_CABIN[cabin]`.
      - `rows = Math.floor((usableLengthIn * section.lengthShare) / pitchIn)`; validate `rows >= 1`.
      - `seats = rows * seatsPerRow`.
    - Validate `totalSeats > 0` and `totalSeats <= model.maxExitLimit`; return `{ ok: true, layout }` (with per-section `{ cabin, seatsPerRow, seatWidthIn, rows, seats }` and `totalSeats`) or `{ ok: false, message }`.
  - **Default Template Builder (`buildDefaultCabinTemplate(airlineId, model)`):**
    - Returns `null` if `model.role === 'freighter'`.
    - Computes `usableWidthIn = model.cabinWidthIn - model.aisleCount * model.aisleWidthIn`, `usableLengthIn = model.cabinLengthIn - model.galleyLavLengthIn`, `blockCount = model.aisleCount + 1`, `maxSeatsPerRow = Math.floor((usableWidthIn + 1e-9) / MIN_SEAT_WIDTH_BY_CABIN.economy)`, and `seatsPerRow = Math.min(maxSeatsPerRow, model.maxExitLimit)`.
    - Returns `null` if `seatsPerRow < blockCount`, `usableLengthIn < MIN_PITCH_BY_CABIN.economy`, or `model.maxExitLimit < 1`.
    - Deterministic block partitioning (`base = Math.floor(seatsPerRow / blockCount)`, `rem = seatsPerRow % blockCount`):
      - `blockCount === 1`: `[seatsPerRow]`
      - `blockCount === 2`: `[base, base + rem]` (e.g., `5 -> '2-3'`, `6 -> '3-3'`)
      - `blockCount === 3`: `[base, base + rem, base]` (center absorbs remainder: `7 -> '2-3-2'`, `8 -> '2-4-2'`, `9 -> '3-3-3'`, `10 -> '3-4-3'`)
    - Deterministic integer pitch: `basePitch = usableLengthIn >= 30 ? 30 : MIN_PITCH_BY_CABIN.economy`, `maxAllowedRows = Math.floor(model.maxExitLimit / seatsPerRow)`. If `Math.floor(usableLengthIn / basePitch) <= maxAllowedRows`, use `pitchIn = basePitch`; else `pitchIn = Math.max(basePitch, Math.floor(usableLengthIn / (maxAllowedRows + 1)) + 1)`.
    - Emits `CabinTemplate` with `templateId: "tpl-default-${airlineId}-${model.id}".slice(0, 64)`, `airlineId`, `modelId: model.id`, `name: "${model.name} Standard Economy"`, and single section `{ cabin: 'economy', lengthShare: 1, abreastLayout, pitchIn, seatType: 'standard', amenities: { wifi: false, power: false, ife: false } }`.
  - **Deterministic Cabin Quality (`computeCabinQuality(input)`):**
    - Inputs: `{ cabin, seatWidthIn, pitchIn, seatType, amenities, aisleCount, ageTurns, expectedLifespanTurns, distanceKm }`, where `amenities` is installed aircraft cabin hardware (`{ wifi, power, ife }`).
    - Compute normalized sub-scores clamped to `[0, 1]`:
      - `widthScore = clamp((seatWidthIn - MIN_SEAT_WIDTH_BY_CABIN[cabin]) / WIDTH_SPAN_BY_CABIN[cabin], 0, 1)` (`WIDTH_SPAN_BY_CABIN = { economy: 4.5, premium_economy: 4.0, business: 8.0, first: 10.0 }`).
      - `pitchScore = clamp((pitchIn - MIN_PITCH_BY_CABIN[cabin]) / PITCH_SPAN_BY_CABIN[cabin], 0, 1)` (`PITCH_SPAN_BY_CABIN = { economy: 8, premium_economy: 8, business: 34, first: 24 }`).
      - `seatTypeScore = SEAT_TYPE_SCORE[seatType]` (`{ standard: 0.25, recliner: 0.5, angle_flat: 0.72, lie_flat: 0.9, suite: 1.0 }`).
      - `amenityScore = (wifi ? 0.35 : 0) + (power ? 0.3 : 0) + (ife ? 0.35 : 0)`.
    - Combine: `base = 0.22 * widthScore + 0.23 * pitchScore + 0.3 * seatTypeScore + 0.25 * amenityScore`, `agePenalty = 0.12 * clamp(ageTurns / Math.max(1, expectedLifespanTurns), 0, 1)`, `widebodyBonus = aisleCount === 2 && (cabin === 'business' || cabin === 'first') && distanceKm >= 3_500 ? 0.08 : 0`.
    - Return `clamp(0.15 + 0.85 * base - agePenalty + widebodyBonus, 0.1, 1.0)`.

- **R4 (Operating Costs, Market Value & Depreciation — `src/engine/fleet/economics.ts`):**
  - Constants in `src/engine/fleet/config.ts`:
    - `DEFAULT_FUEL_PRICE_PER_KG = 0.85` (USD/kg)
    - `SCRAP_FLOOR_RATIO = 0.08`
    - `OUT_OF_PRODUCTION_VALUE_FACTOR = 0.85`
    - `STORAGE_MAINTENANCE_FACTOR = 0.25`
  - **Aging Multiplier (`computeAgingMultiplier(ageRatio, condition)`):**
    - `1 + 0.6 * Math.pow(clamp(ageRatio, 0, 1.5), 1.5) + 0.5 * (1 - clamp(condition, 0, 1))`.
  - **Per-Turn Operating Cost (`computeAirframeOperatingCost(airframe, model, turnFlightHours, fuelPricePerKg = DEFAULT_FUEL_PRICE_PER_KG, statusOverride?)`):**
    - Uses `effectiveStatus = statusOverride ?? airframe.status` and `safeHours = Number.isFinite(turnFlightHours) ? Math.max(0, turnFlightHours) : 0`.
    - `'on_order'` or `'retired'`: `{ fuelCost: 0, maintenanceCost: 0, totalCost: 0 }`.
    - `'stored'`: `{ fuelCost: 0, maintenanceCost: model.baseMaintenancePerTurn * STORAGE_MAINTENANCE_FACTOR * computeAgingMultiplier(airframe.ageTurns / model.expectedLifespanTurns, airframe.condition), totalCost: maintenanceCost }`.
    - `'active'`:
      - `fuelCost = safeHours * model.fuelBurnPerHour * fuelPricePerKg`.
      - `maintenanceCost = (model.baseMaintenancePerTurn + safeHours * model.baseMaintenancePerFlightHour) * computeAgingMultiplier(airframe.ageTurns / model.expectedLifespanTurns, airframe.condition)`.
      - `totalCost = fuelCost + maintenanceCost`.
  - **Market Value (`computeAirframeMarketValue(airframe, model, currentYear)`):**
    - `'on_order'` returns `0` (undelivered order).
    - `'active' | 'stored' | 'retired'`:
      - `ageRatio = clamp(airframe.ageTurns / model.expectedLifespanTurns, 0, 1)`.
      - `ageFactor = Math.pow(1 - ageRatio, 1.35)`.
      - `conditionFactor = 0.5 + 0.5 * clamp(airframe.condition, 0, 1)`.
      - `productionFactor = model.endOfProductionYear !== null && currentYear > model.endOfProductionYear ? OUT_OF_PRODUCTION_VALUE_FACTOR : 1.0`.
      - Return `Math.round(Math.max(SCRAP_FLOOR_RATIO * model.listPrice, model.listPrice * ageFactor * conditionFactor * productionFactor))`.
  - **Fleet Summary (`summarizeFleetEconomics(fleet, modelsById, currentYear, flightHoursByAirframe, fuelPricePerKg = DEFAULT_FUEL_PRICE_PER_KG, operatingStatusByAirframe?)`):**
    - `flightHoursByAirframe: Readonly<Record<string, number>>`; optional `operatingStatusByAirframe?: Readonly<Record<string, AirframeStatus>>`.
    - Iterates `fleet.airframes` (missing `modelsById[airframe.modelId]` contributes `0` cost/value without throwing), computes `marketValue` from post-turn `airframe.status` and `operatingCost` using `operatingStatusByAirframe?.[airframe.airframeId] ?? airframe.status`.
    - Returns `FleetEconomicsSummary`: `{ totalMarketValue, totalFuelCost, totalMaintenanceCost, totalOperatingCost, activeCount, onOrderCount, storedCount, retiredCount, byAirframe: readonly AirframeEconomicsRecord[] }` where each `AirframeEconomicsRecord` is `{ airframeId, modelId, status, marketValue, fuelCost, maintenanceCost, totalOperatingCost }`, sorted by `compareUtf16(airframeId)`.

- **R5 (Airframe Instances, Manufacturer Orders, Backlog Queue & Turn Lifecycle — `src/engine/fleet/orders.ts`, `src/engine/fleet/lifecycle.ts`):**
  - `FleetState` in `src/engine/fleet/types.ts`:
    - `{ nextAirframeSeq: number; airframes: readonly AirframeInstance[]; cabinTemplates: readonly CabinTemplate[]; manufacturerBacklog: Readonly<Record<string, ManufacturerBacklogState>>; routeAssignments: readonly RouteAssignment[] }`.
    - `createEmptyFleetState()` initializes `{ nextAirframeSeq: 1, airframes: [], cabinTemplates: [], manufacturerBacklog: {}, routeAssignments: [] }`.
    - `AirframeInstance`: `{ airframeId, modelId, ownerId, ownershipType: 'owned', status: 'on_order' | 'active' | 'stored' | 'retired', orderTurn, deliveryTurn, ageTurns, flightHours, condition, cabinTemplateId: string | null }`.
    - `ManufacturerBacklogState`: `{ queuedUnits: number }`.
    - `RouteAssignment`: `{ assignmentId, airframeId, airlineId, originAirportId, destinationAirportId, serviceMode: 'passenger' | 'cargo' | 'both', frequencyPerTurn, fares: Readonly<Partial<Record<CabinClass, number>>>, groundQuality }`.
  - **Shared Block-Time Helper (`computeBlockMinutes(distanceKm, cruiseSpeedKts)` in `src/engine/fleet/lifecycle.ts`):**
    - `Math.round((distanceKm / (cruiseSpeedKts * 1.852)) * 60) + TURNAROUND_BLOCK_BUFFER_MIN` (`TURNAROUND_BLOCK_BUFFER_MIN = 30`). Reused by `advanceFleetTurn`, `validateRouteAssignment`, `projectFleetToFlightEdges`, and `projectFleetToCargoEdges`.
  - **Order Placement (`placeAircraftOrder(fleet, request)`):**
    - Request: `{ model, ownerId, currentTurn, startYear, startMonthIndex, cabinTemplateId?: string | null, availableCash?: number }`.
    - Return type: `{ ok: true; fleet: FleetState; airframe: AirframeInstance; purchaseCost: number; remainingCash: number | null; message: string } | { ok: false; message: string }`.
    - Validate `ownerId` (`ENTITY_ID_PATTERN` and not in `FORBIDDEN_RECORD_KEYS`).
    - Resolve `currentYear = Math.floor((startYear * 12 + startMonthIndex + normalizeTurn(currentTurn)) / 12)`.
    - **Era Gating:** Orderable iff `currentYear >= model.launchYear && (model.endOfProductionYear === null || currentYear <= model.endOfProductionYear)`; otherwise return `{ ok: false, message }`.
    - **Optional Cash Check:** If `availableCash !== undefined`, reject calmly when `!Number.isFinite(availableCash) || availableCash < model.listPrice`. On success, `remainingCash = availableCash !== undefined ? availableCash - model.listPrice : null`.
    - **Cabin Template Binding:**
      - For `'freighter'`: reject non-null/non-undefined `cabinTemplateId` calmly; store `cabinTemplateId: null`.
      - For `'passenger'` / `'combi'`: if `cabinTemplateId` is provided (non-null), verify it exists in `fleet.cabinTemplates` for `(ownerId, model.id)` and passes `calculateCabinLayout`. If omitted/`null`, scan existing templates for `(ownerId, model.id)` in `compareUtf16(templateId)` order and bind the first valid one; if none exist or none are valid, call `buildDefaultCabinTemplate(ownerId, model)`—if `null`, return `{ ok: false, message }` calmly; if its `templateId` already collides with an existing template ID, append the lowest free `-2`, `-3`, ... suffix (keeping `<= 64` chars) and append the new template to `fleet.cabinTemplates`.
    - **Backlog & Delivery Turn:**
      - Read `queuedUnits = fleet.manufacturerBacklog[model.id]?.queuedUnits ?? 0`.
      - `deliveryTurn = normalizeTurn(currentTurn) + model.baseLeadTurns + Math.floor(queuedUnits / model.monthlyProductionRate)`.
      - Increment `manufacturerBacklog[model.id].queuedUnits` by `1`.
      - Allocate deterministic `airframeId = "af-${String(fleet.nextAirframeSeq).padStart(6, '0')}"` and increment `nextAirframeSeq` by `1`.
      - Append `AirframeInstance` (`status: 'on_order'`, `orderTurn: normalizeTurn(currentTurn)`, `deliveryTurn`, `ageTurns: 0`, `flightHours: 0`, `condition: 1`, `ownershipType: 'owned'`).
    - Message uses `formatTurnLabel(startYear, startMonthIndex, deliveryTurn)`.
  - **Turn Lifecycle (`advanceFleetTurn(fleet, nextTurn, context)`):**
    - Context (`FleetTurnContext`): `{ modelsById: Readonly<Record<string, AircraftModelSeed>>; airportCoordsById: Readonly<Record<string, GeoPoint>>; currentYear: number; fuelPricePerKg?: number }`.
    - Constants in `src/engine/fleet/config.ts`: `BASE_CONDITION_DECAY_PER_TURN = 0.0015`, `FLIGHT_HOUR_CONDITION_DECAY = 0.000005`, `STORAGE_CONDITION_DECAY_FACTOR = 0.25`, `RETIREMENT_CONDITION_THRESHOLD = 0.25`, `TURNAROUND_BLOCK_BUFFER_MIN = 30`.
    - On `nextTurn` (preserving immutability of input `fleet`):
      - `'on_order'` airframes with `nextTurn >= deliveryTurn`: transition to `'active'`, decrement `manufacturerBacklog[modelId].queuedUnits` by `1` (clamped `>= 0`), record operating status `'on_order'` (so the delivery turn incurs `0` operating cost), and emit `{ kind: 'delivered', airframeId, modelId, message }`.
      - Already-delivered `'active'` airframes:
        - Compute `turnFlightHours` by summing `(computeBlockMinutes(computeDistanceKm(origin, dest), model.cruiseSpeedKts) / 60) * assignment.frequencyPerTurn` across `fleet.routeAssignments` for `airframeId` whose airports exist in `airportCoordsById`.
        - Compute `nextAgeTurns = airframe.ageTurns + 1`, `nextFlightHours = airframe.flightHours + turnFlightHours`, and `nextCondition = clamp(airframe.condition - (BASE_CONDITION_DECAY_PER_TURN + FLIGHT_HOUR_CONDITION_DECAY * turnFlightHours) * (1 + 0.5 * (nextAgeTurns / model.expectedLifespanTurns)), 0, 1)`.
        - Record pre-retirement operating status `'active'` for this turn's operating cost.
      - `'stored'` airframes: compute `nextAgeTurns = airframe.ageTurns + 1`, `nextCondition = clamp(airframe.condition - BASE_CONDITION_DECAY_PER_TURN * STORAGE_CONDITION_DECAY_FACTOR, 0, 1)`, and record pre-retirement operating status `'stored'`.
      - Retirement: any `'active'` or `'stored'` airframe with `nextAgeTurns >= model.expectedLifespanTurns || nextCondition <= RETIREMENT_CONDITION_THRESHOLD` transitions to `'retired'`, has all its entries removed from `routeAssignments`, and emits `{ kind: 'retired', airframeId, modelId, message }`.
      - Compute `economics = summarizeFleetEconomics(nextFleet, modelsById, currentYear, turnFlightHoursByAirframe, fuelPricePerKg, operatingStatusByAirframe)` so operating costs reflect the turn's pre-retirement operating status (and `0` for newly delivered/on-order/already-retired) while `marketValue` and counts reflect post-turn `nextFleet`.
      - Sort `deliveredAirframeIds`, `retiredAirframeIds` by `compareUtf16`, and `notifications: readonly FleetTurnNotification[]` by `compareUtf16(airframeId)` then `compareUtf16(kind)`.
    - Return `{ fleet, economics, deliveredAirframeIds, retiredAirframeIds, notifications }`.

- **R6 (Operational/Regulatory Restrictions & `FlightEdge` Projection — `src/engine/fleet/restrictions.ts`, `src/engine/fleet/projectEdges.ts`):**
  - **Authority Mapping (`resolveRegulatoryAuthority(countryCode)`):**
    - `US -> 'FAA'`, EU-27 + EFTA (`AT, BE, BG, CH, CY, CZ, DE, DK, EE, ES, FI, FR, GR, HR, HU, IE, IS, IT, LI, LT, LU, LV, MT, NL, NO, PL, PT, RO, SE, SI, SK`) `-> 'EASA'`, `GB -> 'UK_CAA'`, `CN -> 'CAAC'`, `BR -> 'ANAC'`, `JP -> 'JCAB'`, all other ISO-2 codes `-> 'DEFAULT'`.
    - `isCertifiedForAuthority(certifications, authority)`: returns `true` iff `certifications.includes(authority)` OR (`authority === 'DEFAULT'` && (`certifications.includes('FAA')` || `certifications.includes('EASA')` || `certifications.includes('DEFAULT')`)).
  - **Route Assignment Validation (`validateRouteAssignment(input: ValidateRouteAssignmentInput)`):**
    - Input: `{ fleet: Readonly<FleetState>; assignment: Readonly<RouteAssignment>; resolvedWorld: Readonly<ResolvedWorld> }`.
    - Output: `{ ok: true } | { ok: false; reasonCode: RouteValidationReasonCode; message: string }`.
    - Deterministic ordered checks:
      1. Airframe exists in `fleet.airframes`, `status === 'active'`, and its model exists in `resolvedWorld.aircraftModelsById` (`'AIRFRAME_INACTIVE'`).
      2. Ownership: `assignment.airlineId === airframe.ownerId` (`'OWNERSHIP_MISMATCH'`).
      3. Origin and destination exist in `resolvedWorld.demandInput.airports` and `resolvedWorld.airportsMeta`, are distinct (`originAirportId !== destinationAirportId`), and both have `active: true` (`'AIRPORT_UNAVAILABLE'`).
      4. Role vs. `serviceMode` compatibility (`'ROLE_INCOMPATIBLE'`): `'freighter'` allows `'cargo'` only; `'passenger'` allows `'passenger' | 'both'`; `'combi'` allows `'passenger' | 'cargo' | 'both'`.
      5. Certification check in **origin-then-destination** order via `isCertifiedForAuthority` (`'CERTIFICATION_REQUIRED'`).
      6. Runway check in **origin-then-destination** order against `resolvedWorld.airportsMeta[id].maxRunwayFt` (reflecting timeline + `CampaignWorldDelta` upgrades): reject if `maxRunwayFt === null` (`'RUNWAY_UNKNOWN'`) or `model.minRunwayFt > maxRunwayFt` (`'RUNWAY_TOO_SHORT'`).
      7. Range check: `computeDistanceKm(origin, dest) <= model.rangeKm` (`'RANGE_EXCEEDED'`).
      8. For passenger-carrying modes (`'passenger' | 'both'`): bound `CabinTemplate` exists in `fleet.cabinTemplates` for `(airframe.ownerId, airframe.modelId)`, passes `calculateCabinLayout`, and every active cabin in the layout has a positive safe integer `fares[cabin]` (`Number.isSafeInteger(fare) && fare > 0`) (`'CABIN_OR_FARE_INVALID'`).
      9. Schedule & quality check: `Number.isFinite(assignment.frequencyPerTurn) && assignment.frequencyPerTurn > 0`, `Number.isFinite(assignment.groundQuality) && assignment.groundQuality >= 0 && assignment.groundQuality <= 1`, and for passenger/both modes every projected `seatsOffered = Math.max(1, Math.round(section.seats * assignment.frequencyPerTurn))` is a positive safe integer (`'SCHEDULE_INVALID'`).
      10. Utilization check: sum monthly block hours `(computeBlockMinutes(distanceKm, model.cruiseSpeedKts) / 60) * frequencyPerTurn` over existing `fleet.routeAssignments` for `assignment.airframeId` **excluding** any entry with `existing.assignmentId === assignment.assignmentId` (so editing an assignment replaces its hours), plus the candidate assignment `<= MAX_UTILIZATION_HOURS_PER_TURN` (`480` hours) (`'UTILIZATION_EXCEEDED'`).
  - **Passenger Edge Projection (`projectFleetToFlightEdges(fleet, resolvedWorld)`):**
    - Sort candidate `RouteAssignment`s with `serviceMode !== 'cargo'` by `compareUtf16(assignmentId)`, deduplicating any duplicate `assignmentId` (keeping the first valid entry).
    - Skip any assignment failing required `FlightEdge` invariants (empty `assignmentId`/`airlineId`, non-`'active'` airframe, `assignment.airlineId !== airframe.ownerId`, missing/freighter model, missing/inactive/coincident airports, missing/invalid cabin template, non-positive/non-finite `frequencyPerTurn`, `groundQuality` outside `[0, 1]`, or any active layout cabin missing a positive safe integer `fares[cabin]` or producing non-safe-integer `seatsOffered`).
    - Compute `distanceKm = computeDistanceKm(origin, dest)`, `flightMinutes = computeBlockMinutes(distanceKm, model.cruiseSpeedKts)`, and `reliability = clamp(0.65 + 0.34 * airframe.condition - 0.1 * clamp(airframe.ageTurns / model.expectedLifespanTurns, 0, 1), 0.5, 0.99)`.
    - Emit `CabinOffer`s sorted by `CABIN_RANK` (`seatsOffered = Math.max(1, Math.round(section.seats * assignment.frequencyPerTurn))`, `fare = assignment.fares[section.cabin]`, `quality = computeCabinQuality(...)`) and `FlightEdge` (`id: assignment.assignmentId`) sorted by `compareUtf16(id)`.
    - Never mutates or modifies `src/engine/demand/`.

- **R7 (Sibling Cargo Demand Engine, Belly/Freighter Allocation & Renderer ViewModel — `src/engine/cargo/`, `src/renderer/`):**
  - **Cargo Domain Types (`src/engine/cargo/types.ts`):**
    - `CargoEdge`: `{ id, airlineId, originAirportId, destinationAirportId, serviceMode: 'cargo' | 'both', cargoCapacityTons, frequencyPerTurn, flightMinutes, reliability }`.
    - `FlightCargoSnapshot`: `{ cargoEdgeId, airlineId, originAirportId, destinationAirportId, serviceMode: 'cargo' | 'both', capacityTons, demandTons, carriedTons, spilledTons, loadFactor }`.
    - `OdCargoMarketSnapshot`: `{ originRegionId, destinationRegionId, distanceKm, potentialTons, carriedTons, spilledTons }`.
    - `CargoDiagnostics`: `{ totalPotentialTons, totalCarriedTons, totalSpilledTons, evaluatedOdPairs, activeCargoEdges }`.
    - `CargoSnapshot`: `{ flightCargos: readonly FlightCargoSnapshot[]; odCargoMarkets: readonly OdCargoMarketSnapshot[]; diagnostics: CargoDiagnostics }`.
    - `CargoEngineResult`: `{ ok: true; snapshot: CargoSnapshot } | { ok: false; message: string }`.
  - **Payload-Range Curve (`computeEffectiveCargoTons(model, serviceMode, distanceKm)`):**
    - Return `0` if `!Number.isFinite(distanceKm) || distanceKm < 0 || distanceKm > model.rangeKm`, or if `serviceMode === 'passenger'`, or if `(model.role === 'freighter' && serviceMode !== 'cargo')`, or if `(model.role === 'passenger' && serviceMode !== 'both')`.
    - `baseTons = model.role === 'freighter' ? model.totalCargoTons : serviceMode === 'cargo' ? model.totalCargoTons : model.bellyCargoTons`.
    - `rangeRatio = distanceKm / model.rangeKm`; if `rangeRatio <= 0.75`, return `baseTons`; else `baseTons * (1 - ((rangeRatio - 0.75) / 0.25) * 0.65)`.
  - **Cargo Edge Projection (`projectFleetToCargoEdges(fleet, resolvedWorld)`):**
    - Sort candidate `'cargo' | 'both'` assignments by `compareUtf16(assignmentId)` (deduplicating duplicate `assignmentId`), filtering to valid non-empty `assignmentId`/`airlineId` (not in `FORBIDDEN_RECORD_KEYS`), `'active'` owned airframes (`assignment.airlineId === airframe.ownerId`) between distinct active airports with finite positive `frequencyPerTurn`, `effectiveTons = computeEffectiveCargoTons(model, assignment.serviceMode, distanceKm) > 0`, and finite `cargoCapacityTons = effectiveTons * assignment.frequencyPerTurn > 0`.
    - Emit `CargoEdge` (`id: assignment.assignmentId`, `cargoCapacityTons: effectiveTons * assignment.frequencyPerTurn`, `flightMinutes: computeBlockMinutes(distanceKm, model.cruiseSpeedKts)`, `reliability`) sorted by `compareUtf16(id)`.
  - **Sibling Cargo Resolver (`resolveCargoTurn(resolvedWorld, cargoEdges)` in `src/engine/cargo/resolve.ts`):**
    - Validate every `CargoEdge` (non-empty `id` not in `FORBIDDEN_RECORD_KEYS`, unique `id`, non-empty `airlineId`, `originAirportId` and `destinationAirportId` exist in `resolvedWorld.demandInput.airports`, `originAirportId !== destinationAirportId`, `serviceMode` in `'cargo' | 'both'`, finite `cargoCapacityTons > 0`, `frequencyPerTurn > 0`, `flightMinutes > 0`, `reliability` in `[0, 1]`), returning `{ ok: false, message }` with calm copy on failure.
    - Deduplicate `resolvedWorld.demandInput.groundBridges` by `(regionId, airportId)` (known regions and active airports only) and filter `cargoEdges` to active-to-active edges (`origin.active && dest.active`).
    - Register each active `CargoEdge` under every ordered bridged region pair `(rO, rD)` (`rO !== rD`) where `rO` bridges to `edge.originAirportId` and `rD` bridges to `edge.destinationAirportId`. Evaluate **only** ordered region pairs `(rO, rD)` that have at least one direct candidate `CargoEdge` (avoiding $O(R^2)$ unserved work and guaranteeing exact conservation).
    - Compute deterministic regional cargo potential for each connected `(originRegion, destRegion)`:
      - `distanceKm = computeDistanceKm(originRegion, destRegion)`.
      - `economicMass = Math.sqrt((originRegion.population * originRegion.gdpPerCapita) / 1e9) * Math.sqrt((destRegion.population * destRegion.gdpPerCapita) / 1e9)`.
      - `businessFactor = 0.4 + 0.6 * ((originRegion.businessIndex + destRegion.businessIndex) / 2)`.
      - `distanceFactor = Math.max(0.15, Math.min(1.5, Math.pow(Math.max(distanceKm, 250) / 1_500, 0.25) * Math.exp(-distanceKm / 18_000)))`.
      - Symmetric affinity lookup: canonical key `compareUtf16(originRegion.id, destRegion.id) < 0 ? "${originRegion.id}|${destRegion.id}" : "${destRegion.id}|${originRegion.id}"` against `resolvedWorld.demandInput.affinities` (`affinityMul = affinity?.affinityMultiplier ?? 1`).
      - `potentialTons = 0.35 * economicMass * businessFactor * distanceFactor * affinityMul`.
    - Allocate each evaluated OD pair's `potentialTons` across its direct candidate `CargoEdge`s proportionally to `weight = edge.cargoCapacityTons * (0.5 + 0.5 * edge.reliability) / Math.max(30, edge.flightMinutes)`.
    - Clamp each edge: `carriedTons = Math.min(edge.cargoCapacityTons, demandTons)`, `spilledTons = Math.max(0, demandTons - edge.cargoCapacityTons)`, `loadFactor = carriedTons / edge.cargoCapacityTons`, and back-project each edge's fill ratio (`demandTons > 0 ? carriedTons / demandTons : 0`) to its contributing OD pairs so `od.carriedTons + od.spilledTons === od.potentialTons` and `sum(od.carriedTons) === sum(edge.carriedTons)` (within `1e-9`).
    - Return `{ ok: true, snapshot }` with `flightCargos` sorted by `compareUtf16(cargoEdgeId)`, `odCargoMarkets` sorted by `compareUtf16(originRegionId)` then `compareUtf16(destinationRegionId)`, invariant to input permutation.
  - **Renderer ViewModel Parity (`src/renderer/types.ts`, `src/renderer/viewModel.ts`):**
    - Add optional `cargoCarriedTons?: number`, `cargoCapacityTons?: number`, `cargoSpilledTons?: number`, `cargoLoadFactor?: number` to `RouteLegVM` and `RouteCorridorVM`.
    - Extend `buildGlobeViewModel(world, snapshot, turnNumber, cargoSnapshot?)` with an optional 4th parameter `cargoSnapshot?: CargoSnapshot`:
      - When omitted, output is bit-for-bit identical to existing behavior.
      - When supplied:
        - Include cargo-only carriers from active non-coincident `cargoSnapshot.flightCargos` in `vm.airlineIds` (sorted) and `vm.airlinesById` (falling back to `DEFAULT_AIRLINE_COLOR_HEX` if absent from `world.airlinesMeta`).
        - Filter `cargoSnapshot.flightCargos` to active airports and omit coincident endpoints with the same warning format as passenger routes; fold multiple `FlightCargoSnapshot`s sharing `(airlineId, originAirportId, destinationAirportId)` by summing `carriedTons`, `capacityTons`, and `spilledTons` and computing `cargoLoadFactor = capacityTons > 0 ? carriedTons / capacityTons : 0`.
        - Attach folded cargo metrics onto matching passenger `RouteLegVM`s without altering passenger-driven `loadFactor` or `colorHex` on mixed legs/corridors.
        - If a directed cargo leg belongs to an existing corridor `${airlineId}|${minAirportId}|${maxAirportId}` where that direction is `null` (hybrid corridor: passenger one way, cargo-only the opposite way), populate that direction as a cargo-only `RouteLegVM` (`flightEdgeIds: []`, `cabinMask: 0`, `seatsOffered: 0`, `passengersBoarded: 0`, `loadFactor: 0`, `spilledDemand: 0`, `colorHex: getRouteLoadColorHex(cargoLoadFactor, cargoSpilledTons)`, `cabins: {}`, plus cargo fields).
        - If neither direction has a passenger `FlightEdge`, group forward and reverse cargo-only legs into one canonical `RouteCorridorVM` (`id: "${airlineId}|${minAirportId}|${maxAirportId}"`, `cabinMask: 0`, `seatsOffered: 0`, `colorHex: getRouteLoadColorHex(cargoLoadFactor, cargoSpilledTons)`), participating in canonical airline-only `compareUtf16` lane fanning and `AirportNodeVM.routeCount` / `airlineIds`.
        - On any `RouteCorridorVM` with at least one cargo leg, aggregate `cargoCarriedTons` (sum), `cargoCapacityTons` (sum), `cargoSpilledTons` (sum), and `cargoLoadFactor` (`Math.max` bottleneck across cargo legs).
        - In `isRouteVisible(route, filters)`: specific passenger `cabinClass !== 'ALL'` hides cargo-only corridors (`corridor.cabins[cabin]` is `undefined`); under `cabinClass === 'ALL'` and `spillOnly === true`, visible iff `slice.spilledDemand > 0 || (route.cargoSpilledTons ?? 0) > 0`.

- **R8 (`SimulationState` Ownership, `advanceTurn` & In-Place v2 Schema — `src/engine/`, `src/persistence/`):**
  - Extend `SimulationState` (`src/engine/state.ts`) with `readonly fleet: FleetState`, initialized via `createEmptyFleetState()` in `createInitialState` (optional `fleet?: FleetState` in `CreateInitialStateOptions`).
  - Extend `advanceTurn(state: SimulationState, fleetContext?: FleetTurnContext): SimulationState` (`src/engine/turn.ts`) so providing `fleetContext` immutably applies `advanceFleetTurn(state.fleet, nextTurn, fleetContext).fleet`, while 1-argument callers preserve `state.fleet` unchanged.
  - Update `src/persistence/schema.ts` in place at `CURRENT_SCHEMA_VERSION = 2` (no migration step or schema version bump) with `z.strictObject` validation, `FORBIDDEN_RECORD_KEYS` rejection, unique ID checks (`airframeId`, `templateId`, `assignmentId`), and bounded caps (`MAX_FLEET_AIRFRAMES = 5_000`, `MAX_CABIN_TEMPLATES = 1_000`, `MAX_ROUTE_ASSIGNMENTS = 10_000`, `MAX_BACKLOG_MODELS = 500`), enforcing field invariants: `nextAirframeSeq` positive safe int, `deliveryTurn >= orderTurn`, `condition` in `[0, 1]`, `ageTurns` non-negative safe int, `flightHours >= 0`, `CabinTemplate.name` trimmed length `1..128`, `sections` length `1..4` with unique `cabin` and `sum(lengthShare) <= 1 + 1e-9`, `abreastLayout` matching `/^[1-9]\d*(?:-[1-9]\d*)*$/` (max length `32`), `CabinAmenities` strict `{ wifi, power, ife }` booleans, `originAirportId !== destinationAirportId`, `frequencyPerTurn > 0`, `groundQuality` in `[0, 1]`, and `fares` strict plain object of optional positive safe integers (`exactOptionalPropertyTypes`-safe transform).

## User-Facing Behavior & Copy

Calm US English (`en-US`) engine validation and status messages with zero stack traces, raw error codes, or developer jargon. Placeholders use `{cabinLabel}` (`economy -> "Economy"`, `premium_economy -> "Premium Economy"`, `business -> "Business"`, `first -> "First"`), `{serviceModeLabel}` (`passenger -> "passenger"`, `cargo -> "cargo-only"`, `both -> "combined passenger and cargo"`), `{seatWidthIn}` / `{minWidth}` formatted to 1 decimal place (`.toFixed(1)`), and `{pitchIn}` / `{minPitch}` formatted as integer when whole or 1 decimal place otherwise:

- Order confirmed: `"Order confirmed for {modelName}. Estimated delivery: {deliveryLabel}."`
- Model not yet launched: `"Not yet available — launches in {launchYear}."`
- Model out of production: `"{modelName} is no longer in production (ended in {endOfProductionYear})."`
- Insufficient funds: `"Insufficient funds to order {modelName}."`
- Default layout unavailable: `"No valid default cabin layout is available for {modelName}."`
- Airframe delivered: `"{airframeId} ({modelName}) has been delivered and entered active service."`
- Airframe retired: `"{airframeId} ({modelName}) reached end of service life and was retired."`
- Freighter cabin layout rejected: `"Dedicated freighter models do not support passenger cabin layouts."`
- Cabin layout too narrow: `"Abreast layout '{abreastLayout}' leaves {seatWidthIn}\" per seat, below the {minWidth}\" minimum for {cabinLabel}."`
- Pitch too tight: `"Seat pitch of {pitchIn}\" is below the {minPitch}\" minimum for {cabinLabel}."`
- Exit limit exceeded: `"Total seats ({totalSeats}) exceed the {maxExitLimit}-seat certified exit limit."`
- Ownership mismatch: `"Airframe {airframeId} is not operated by the selected airline."`
- Runway unknown: `"{airportId} has no verified runway length on record for {modelName}."`
- Runway too short: `"{airportId} runway ({runwayFt} ft) is shorter than the {minRunwayFt} ft required for {modelName}."`
- Certification missing: `"{modelName} lacks regulatory certification for {authority} airspace ({airportId})."`
- Range exceeded: `"Route distance ({distanceKm} km) exceeds the {rangeKm} km maximum range of {modelName}."`
- Role incompatible: `"{modelName} cannot operate in {serviceModeLabel} service mode."`

## Acceptance Criteria

- [ ] **AC1 (Layer Boundaries & Purity):** `src/engine/demand/` is untouched; `src/engine/fleet/` and `src/engine/cargo/` pass ESLint (`globals: {}`, zero `as` casts, `prefer-readonly-parameter-types`, zero comments) and `>= 90%` per-file lines/branches coverage; `src/renderer/**` has zero `@/data/*` imports.
- [ ] **AC2 (Catalog Codecs & 4 Seed Models):** `manufacturers.json` (`airbus`, `boeing`, `comac`) and `aircraft-models.json` (`a320neo`, `b787_9`, `b777f`, `c919`) decode/encode losslessly via `src/data/codecs.ts`, load through `fetchDataset.ts` and `loadDiskDataset.ts`, populate `WorldSeed` and `ResolvedWorld`, and pass `scripts/check-bundle-size.mjs`; invalid FKs, duplicate IDs, bad certifications, or freighter/passenger geometry violations fail calmly.
- [ ] **AC3 (Parametric Cabin Math & Quality):** `calculateCabinLayout` deterministically computes `seatWidthIn`, `rows`, and `seats` from usable fuselage geometry, rejects narrow/tight/over-exit/malformed/freighter configurations with calm copy, `buildDefaultCabinTemplate` builds exact deterministic defaults for passenger/combi models (returning `null` for freighters or degenerate unbuildable models), and `computeCabinQuality` maps layout, installed cabin hardware amenities (`wifi`, `power`, `ife`), age, and long-haul widebody comfort monotonically into `[0.1, 1.0]`.
- [ ] **AC4 (Operating Costs & Depreciation):** `computeAirframeOperatingCost`, `computeAirframeMarketValue` (`0` for `'on_order'`, scrap-floored depreciation for delivered statuses), and `summarizeFleetEconomics` (supporting optional `operatingStatusByAirframe`) follow exact age/condition/out-of-production/storage formulas with deterministic UTF-16 ordering.
- [ ] **AC5 (Orders, Backlog & Turn Lifecycle):** `placeAircraftOrder` enforces `[launchYear, endOfProductionYear]` gating, finite cash validation, freighter `null` vs. passenger/combi template binding (auto-creating default templates when omitted and failing calmly if `null`), deterministic `airframeId` sequencing starting at `1`, and `deliveryTurn` queuing; `advanceFleetTurn` transitions `on_order -> active` (zero operating cost on delivery turn), decrements `queuedUnits` (clamped `>= 0`), accumulates `ageTurns`/`flightHours`, degrades `condition` using `nextAgeTurns`, retires expired/worn airframes while removing their `routeAssignments` (charging pre-retirement turn operating cost), and emits sorted delivery/retirement notifications.
- [ ] **AC6 (Restrictions & Passenger Edge Projection):** `validateRouteAssignment` enforces active airframe, ownership (`airlineId === ownerId`), airport availability, role/serviceMode compatibility, origin-then-destination authority certification (`CAAC`-only `c919` blocked on US/EU routes), origin-then-destination resolved runway length (respecting `CampaignWorldDelta` extensions and blocking `null` runways), range, positive safe-integer fares, schedule/groundQuality bounds, and `480`-hour monthly utilization cap (replacing existing hours on same `assignmentId`); `projectFleetToFlightEdges` produces sorted `FlightEdge[]` that pass `resolveDemandTurn` without modifying `src/engine/demand/`.
- [ ] **AC7 (Cargo Engine & Mixed-Route Renderer Parity):** `resolveCargoTurn` validates inputs, evaluates only directly connected active bridged region pairs with symmetric affinity lookup, applies payload-range tapering above `75%` range (returning `0` for incompatible role/mode or invalid distance), satisfies exact conservation (`carried + spilled === potential` and `sum(od.carried) === sum(edge.carried)`), is permutation-invariant, and never touches `src/engine/demand/`; `buildGlobeViewModel` preserves bit-for-bit output when `cargoSnapshot` is omitted and handles mixed legs, hybrid passenger/cargo corridors, bidirectional freighter-only corridors, cargo-only carriers in `airlineIds`/`airlinesById`, and `spillOnly` visibility when provided.
- [ ] **AC8 (Persistence v2 & Full Verification):** `SimulationState.fleet` round-trips through `serializeSave`/`deserializeSave` at `CURRENT_SCHEMA_VERSION = 2` with strict field/uniqueness validation, bounded caps, and forbidden-key rejection (no save migration added); `pnpm run verify` (`lint`, `format:check`, `typecheck`, `test`, `build`, `check:size`, `test:e2e`) exits `0`.

## Verification Plan

- Unit / Simulation: Vitest `node` suites (`tests/data/`, `tests/engine/fleet/`, `tests/engine/cargo/`, `tests/engine/turn.test.ts`, `tests/engine/adversarial.test.ts`, `tests/engine/world/resolve.test.ts`, `tests/persistence/`, `tests/renderer/viewModel.test.ts`) maintaining `>= 90%` per-file lines/branches coverage on all covered files.
- E2E / Build: Full `pnpm run verify` (`lint`, `format:check`, `typecheck`, `test`, `build`, `check:size`, `test:e2e`).
