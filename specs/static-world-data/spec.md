# Spec: Static Tabular World Data, Codec Layer & Living-World Delta Seam

Feature Slug: `static-world-data`
Depends On: `specs/demand-engine/` (PR #9), `specs/rendering-engine/` (commit `5eb481f`)

## Goal

Decouple world and scenario data from compiled TypeScript by migrating the prototype dataset out of `src/data/worldSnapshot.ts` into static, schema-plus-rows JSON tables under `public/data/`, turning `src/data/` into a pure serialization/deserialization and dataset-loading layer. Move world-domain contracts, seasonality, 0-based turn calendar formatting, and non-overriding world-resolution logic (`resolveEffectiveWorld`) into `src/engine/world/`, extend `SimulationState` (and persistence v2) to own `datasetVersion`, `scenarioId`, and sparse `worldDelta` mutations, sever all `src/renderer/` dependencies on `src/data/`, wire persistence and async dataset bootstrap into `src/ui/App.tsx`, and add a static-data integrity and size gate to `scripts/check-bundle-size.mjs`.

## Non-Goals

- Populating hundreds or thousands of real-world airports from OurAirports, GeoNames, or World Bank WDI (Step 2 offline ETL pipeline).
- Authoring multi-decade historical timelines (`1970`, `1980`, `1990`) or multiple era scenarios (only the `world/timeline.json` contract, `baseYear` metadata, and single `default` scenario ship here).
- Implementing player/AI UI or gameplay mechanics that mutate regions, airports, bridges, affinities, or airline lounges (only the `CampaignWorldDelta` data model, persistence v2, and pure `resolveEffectiveWorld` merge seam ship here).
- Modifying `src/engine/demand/` algorithms, graph pruning, or Web Worker offloading (Step 3).
- Adding zoom-based airport LOD tiers or spatial picking indexes in `src/renderer/` (Step 4; `displayTier` is carried in `airports.json` and `AirportSeed` ready for Step 4).
- Runtime third-party API calls or binary data formats (MessagePack, Parquet, Protobuf).

## Requirements

- **R1 (Architectural Boundaries, ESLint Rules, TS Projects & Coverage Gates):**
  - Keep `src/engine/demand/` completely untouched.
  - Establish strict acyclic layer boundaries across `src/engine/`, `src/data/`, `src/renderer/`, `src/persistence/`, and `src/ui/`:
    - `src/engine/world/`: 100% pure TypeScript (`types.ts`, `calendar.ts`, `resolve.ts`—re-exported directly via `src/engine/index.ts` with no `src/engine/world/index.ts` barrel so per-file coverage applies cleanly); owns world-seed, scenario-seed, timeline, delta, display-metadata, and `ResolvedWorld` contracts plus `computeSeasonalFactor`, `formatTurnLabel`, and `resolveEffectiveWorld`; inherits `src/engine/**` `globals: {}` and `>= 90%` per-file coverage gates.
    - `src/data/`: wire-format codecs and static dataset loader (`tabular.ts`, `codecs.ts`, `parseDataset.ts`, `fetchDataset.ts`, `index.ts`); allowed to import domain types, constants, and pure helpers from `@/engine` (remove `allowTypeImports: true` on `@/engine` inside `src/data/` in `eslint.config.mjs`) and runtime validation from `zod`; zero inline world fixtures, zero simulation math, and zero imports from `src/renderer/`, `src/persistence/`, `src/ui/`, `three`, `world-atlas`, `topojson-client`, `solid-js`, or `node:*`.
    - `src/data/tabular.ts`, `src/data/codecs.ts`, and `src/data/parseDataset.ts` enforce `languageOptions: { globals: {} }` and `createPureRestrictedGlobals('src/data/')`.
    - `src/data/fetchDataset.ts` is the sole browser I/O module in `src/data/`, with scoped `languageOptions: { globals: { fetch: 'readonly', Response: 'readonly', AbortSignal: 'readonly' } }` and `no-restricted-globals` forbidding DOM, storage, timers, and Node globals (`window`, `document`, `navigator`, `self`, `process`, `globalThis`, `localStorage`, `sessionStorage`, `indexedDB`, `performance`, `Date`, `crypto`, `setTimeout`, `setInterval`, `requestAnimationFrame`), accepting an optional `fetchFn` test seam.
    - Add `src/data/tabular.ts`, `src/data/codecs.ts`, `src/data/parseDataset.ts`, and `src/data/fetchDataset.ts` to `vitest.config.ts` `coverage.include` and `coverage.thresholds` (`lines: 90, branches: 90, perFile: true`).
    - `src/renderer/**`: hard ESLint ban (`no-restricted-imports`) forbidding `@/data` and `@/data/*` via `RENDERER_PARENT_RESTRICTED_IMPORTS`; `src/renderer/types.ts`, `src/renderer/viewModel.ts`, and all renderer modules consume `ResolvedWorld` and display-metadata types exclusively from `@/engine`.
    - `src/persistence/**`: imports `SimulationState`, `CampaignWorldDelta`, and world constants exclusively from `@/engine`; zero imports from `@/data/*`.
    - `src/ui/`: sole runtime composition root calling `fetchWorldDataset` from `@/data`, `loadSave`/`saveGame` from `@/persistence`, and wiring `WorldSeed`, `ScenarioSeed`, and `SimulationState` into `@/engine` and `@/renderer`.
  - Test helper TypeScript & alias isolation:
    - Split `tests` out of `tsconfig.app.json` into `tsconfig.test.json` (referenced from `tsconfig.json`) with `"composite": true`, `"references": [{ "path": "./tsconfig.app.json" }]`, `"include": ["tests", "src/globals.d.ts"]`, matching DOM/SolidJS options (`"lib": ["ES2023", "DOM", "DOM.Iterable"]`, `"jsx": "preserve"`, `"jsxImportSource": "solid-js"`), `"types": ["node", "vite/client"]`, and `"paths": { "@/*": ["./src/*"], "@tests/*": ["./tests/*"] }` so `src/` stays free of `@types/node` while `tests/helpers/loadDiskDataset.ts` can use `node:fs`/`node:path` cleanly under `tsc -b --noEmit`.
    - Map `'@tests': fileURLToPath(new URL('./tests', import.meta.url))` in `vitest.config.ts` `resolve.alias`, and add an `eslint.config.mjs` override giving `tests/helpers/**/*.{ts,tsx}` `languageOptions: { globals: globals.node }`.
  - Update `AGENTS.md` and `eslint.config.mjs` to reflect and enforce all boundaries (preserving `RELATIVE_IMPORT_PATTERN`, `consistent-type-assertions: never`, and `local/no-comments`).

- **R2 (Static Tabular File Layout & Wire Schemas — `public/data/`):**
  - Serve all static data from `public/data/` under Vite's `BASE_URL` (`/AirlineManager/data/` in production/preview, zero external network calls):
    - `public/data/manifest.json` (singleton object):
      - `{ schemaVersion: 1, datasetVersion, asOf, baseYear, defaultScenarioId, attributions, worldFiles: { regions, airports, bridges, affinities, timeline }, scenarios: { [scenarioId]: { scenario, airlines, flightEdges, flightCabins, brandMemories } } }`.
      - All paths in `worldFiles` and `scenarios` are POSIX relative paths resolved from `public/data/` (e.g. `"world/regions.json"`, `"scenarios/default/scenario.json"`—never prefixed with `data/`, `/`, `./`, `..`, backslashes, or a URI scheme).
      - `scenarios` must be non-empty, and `defaultScenarioId` must be a key in `scenarios`.
    - Uniform tabular envelope for every entity table:
      - `{ schemaVersion: 1, table: '<tableName>', columns: string[], rows: unknown[][] }`.
      - `columns` must contain unique strings matching the exact required schema columns for that table (no missing, duplicate, extra/unknown, or prototype-polluting `__proto__`/`constructor`/`prototype` names); decoders map fields strictly by header name (never hardcoded positional assumptions); every row must satisfy `row.length === columns.length` with explicit `null` for absent optional values.
      - Rows in committed files must be deterministically sorted via `compareUtf16` on their canonical primary key.
  - World seed tables (`public/data/world/`):
    - `regions.json` (`table: 'regions'`, PK `id`): `id`, `name`, `countryCode` (`/^[A-Z]{2}$/`), `lat` (`[-90, 90]`), `lon` (`[-180, 180]`), `population` (int `>= 1`), `gdpPerCapita` (`> 0`), `tourismAppeal` (`[0, 1]`), `businessIndex` (`[0, 1]`), `seasonalityBase` (`> 0`), `seasonalityProfile` (`'auto'`), `landmassId` (`ENTITY_ID_PATTERN`), `languageGroup` (`ENTITY_ID_PATTERN`).
    - `airports.json` (`table: 'airports'`, PK `id`): `id`, `iata` (`/^[A-Z]{3}$/` or `null`), `icao` (`/^[A-Z0-9]{4}$/` or `null`), `name`, `city`, `countryCode` (`/^[A-Z]{2}$/`), `lat` (`[-90, 90]`), `lon` (`[-180, 180]`), `elevationFt` (finite integer, may be negative, or `null`), `maxRunwayFt` (integer `>= 1` or `null`), `displayTier` (`1 | 2 | 3 | 4`), `active` (`boolean`), `minConnectionMinutes` (integer `>= 1`), `transferFrictionMinutes` (`>= 0`), `openedYear` (integer or `null`), `closedYear` (integer or `null`, must satisfy `closedYear >= openedYear` when both non-null).
    - `bridges.json` (`table: 'bridges'`, PK `regionId|airportId`): `regionId`, `airportId`, `travelMinutes` (`>= 1`), `transitCost` (`>= 0`), `accessType` (`'urban' | 'metro' | 'regional' | 'rail' | null`).
    - `affinities.json` (`table: 'affinities'`, PK `regionAId|regionBId` with `compareUtf16(regionAId, regionBId) < 0`): `regionAId`, `regionBId`, `affinityMultiplier` (`> 0`), `railCompetitionFactor` (`[0, 1]` or `null`), `oneWayShareOverride` (`[0, 1]` or `null`).
    - `timeline.json` (`table: 'timeline'`, PK `year|monthIndex|id` with zero-padded 4-digit `year` and 2-digit `monthIndex` sort order `(year ASC, monthIndex ASC, compareUtf16(id))`): `id` (`ENTITY_ID_PATTERN`), `year` (integer), `monthIndex` (integer `0..11`), `targetType` (`'region' | 'airport' | 'bridge' | 'affinity'`), `targetId`, `field`, `op` (`'mul' | 'add' | 'floor' | 'ceil' | 'set' | 'lifecycle'`), `value` (`number | boolean | null` constrained by the R4 matrix). Ships with `rows: []` in Step 1.
  - Default scenario files (`public/data/scenarios/default/`):
    - `scenario.json` (singleton object): `{ schemaVersion: 1, id: 'default', name, startYear: 2026, startMonthIndex: 11, playerAirlineId: 'meridian', eraConfig, alliances, previewBaseline }`, where `eraConfig` is `Partial<EraConfig>` (`{ maxStops: 1, minShareCutoff: 0.005, maxSpilloverIterations: 10, spilloverResidualThreshold: 0.01 }` in `default`).
    - `airlines.json` (`table: 'airlines'`, PK `id`): `id`, `name`, `iataCode` (`/^[A-Z0-9]{2}$/`), `colorHex` (`/^#[0-9A-Fa-f]{6}$/` on disk, parsed to `0xRRGGBB` integer in domain model).
    - `flight-edges.json` (`table: 'flight_edges'`, PK `id`): `id`, `airlineId`, `originAirportId`, `destinationAirportId` (`originAirportId !== destinationAirportId`), `frequencyPerTurn` (`> 0`), `flightMinutes` (`> 0`), `reliability` (`[0, 1]`), `groundQuality` (`[0, 1]`).
    - `flight-cabins.json` (`table: 'flight_cabins'`, PK `flightEdgeId|cabin`): `flightEdgeId`, `cabin` (`'economy' | 'premium_economy' | 'business' | 'first'`), `seatsOffered` (integer `>= 1`), `fare` (`> 0`), `quality` (`[0, 1]`).
    - `brand-memories.json` (`table: 'brand_memories'`, PK `airlineId|regionId`): `airlineId`, `regionId`, `awareness` (`[0, 1]`), `reputation` (`[0, 1]`), `ffpLockIn` (`[0, 1]`).
  - Migrate 100% of the prototype dataset from `src/data/worldSnapshot.ts` (23 regions, 31 airports including pure airside hub `DOH`, 30 ground bridges, 11 affinities normalized to `compareUtf16(regionAId, regionBId) < 0`, 6 airlines, 112 directed flight edges, all cabin offers, 20 brand memories, 2 alliances, `eraConfig`, `previewBaseline`, and attribution entries from `src/data/attribution.ts`) into `public/data/`, assigning initial `displayTier` (`1..3`), `landmassId`, and `languageGroup` values.

- **R3 (Pure Tabular Codecs & Dataset Loader — `src/data/`):**
  - `src/data/tabular.ts`:
    - `encodeTable(table, columns, rows)` produces a validated `TabularFile` (`schemaVersion: 1`), enforcing unique non-forbidden column headers and `row.length === columns.length`.
    - `decodeTable(raw, table, columnsSchema)` validates envelope structure (`z.strictObject`), `schemaVersion === 1`, exact `table` match, unique non-prototype-polluting headers (`__proto__`, `constructor`, `prototype` forbidden), exact match with expected column set (rejecting missing or unknown extra columns), exact row lengths, and per-row Zod schemas with zero `as` casts, returning `DataResult<readonly TRow[]>` (`{ ok: true; value } | { ok: false; message }`) with calm, structured error copy.
    - Supports arbitrary column permutation on input (columns reordered in JSON still decode identically).
  - `src/data/codecs.ts`:
    - Bidirectional `encodeWorldSeed` / `decodeWorldSeed`, `encodeScenarioSeed` / `decodeScenarioSeed`, and `decodeManifest` covering every file in R2.
    - Validates single-entity IDs against `ENTITY_ID_PATTERN` (`/^[A-Za-z0-9_-]{1,64}$/`, forbidding `'__proto__'`, `'constructor'`, `'prototype'`), composite IDs against `COMPOSITE_KEY_PATTERN`, rejects duplicate primary keys, converts `#RRGGBB` <-> numeric `colorHex`, sorts each decoded `FlightEdge.cabins` deterministically by `CABIN_RANK[cabin]`, validates every `timeline` row against the R4 `(targetType, field, op, valueType)` matrix, and enforces cross-table referential integrity:
      - Every `bridge` references existing `regionId` and `airportId`.
      - Every `affinity` references distinct existing `regionAId` and `regionBId` with `compareUtf16(regionAId, regionBId) < 0`.
      - Every `timeline` row's `targetId` references an existing entity matching its `targetType` (`region`, `airport`, `bridge`, or canonical `affinity`).
      - Every `flightEdge` references existing `airlineId`, `originAirportId`, `destinationAirportId` (`originAirportId !== destinationAirportId`), and has `>= 1` row in `flightCabins`.
      - Every `flightCabin` references an existing `flightEdgeId` with no duplicate `(flightEdgeId, cabin)` pairs.
      - Every `brandMemory` references existing `airlineId` and `regionId`.
      - `scenario.playerAirlineId` and all `alliances[*].airlineIds` reference existing `airlines`.
  - `src/data/parseDataset.ts`: pure synchronous `parseWorldDataset(rawFiles, scenarioId?)` orchestrating `decodeManifest`, `decodeWorldSeed`, `decodeScenarioSeed`, verifying `scenarioId` exists in `manifest.scenarios` and `scenarioSeed.startYear >= manifest.baseYear`, and running cross-layer integrity checks (`DataResult<LoadedWorldDataset>`, never throws on malformed JSON or objects).
  - `src/data/fetchDataset.ts`: async `fetchWorldDataset({ baseUrl, scenarioId?, fetchFn?, signal? })` normalizing `baseUrl` with a single trailing `/`, checking global `fetch` availability when `fetchFn` is omitted, fetching `${normalizedBaseUrl}data/manifest.json` followed by `Promise.all` of the world and selected scenario JSON files (forwarding `signal`), returning `DataResult<LoadedWorldDataset>` (handling HTTP non-2xx, unknown `scenarioId`, network/abort rejections, and invalid JSON calmly without throwing).

- **R4 (Engine World Domain, 0-Based Calendar & Non-Overriding Resolution Seam — `src/engine/world/`):**
  - **Shared constants & ID rules (`src/engine/world/types.ts`):**
    - `DEFAULT_DATASET_VERSION = 'world-prototype-2026.12.1'`, `DEFAULT_SCENARIO_ID = 'default'`, `ENTITY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/`, `COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/`, `COMPOSITE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}\|[A-Za-z0-9_-]{1,64}$/`, `FORBIDDEN_RECORD_KEYS = ['__proto__', 'constructor', 'prototype']`.
    - `createEmptyWorldDelta(): CampaignWorldDelta` returns a fresh empty delta `{ regions: {}, airports: {}, bridges: {}, affinities: {}, modifiers: [] }`; `EMPTY_WORLD_DELTA` is deeply frozen via `Object.freeze` on the root and all nested collections.
  - **Domain & display-metadata contracts (`src/engine/world/types.ts`):**
    - `WorldSeed`: `{ datasetVersion, asOf, baseYear, regions, airports, bridges, affinities, timeline }`.
    - `ScenarioSeed`: `{ id, name, startYear, startMonthIndex, playerAirlineId, eraConfig, alliances, previewBaseline, airlines, flightEdges, brandMemories }`.
    - `AirportDisplayMeta`: `{ id, iata, icao, name, city, countryCode, elevationFt, maxRunwayFt, displayTier, openedYear, closedYear }` (`maxRunwayFt` holds the resolved high-water value).
    - `RegionDisplayMeta`: `{ id, name, countryCode, landmassId, languageGroup }`.
    - `GroundBridgeDisplayMeta`: `{ id, regionId, airportId, accessType }` (`id = '${regionId}|${airportId}'`, `accessType` holds the resolved value).
    - `AirlineDisplayMeta`: `{ id, name, iataCode, colorHex }`.
    - `AttributionEntry`: `{ id, title, source, license, summary }`.
    - `PreviewKpiBaseline`: `{ cash, profitLoss, debt, cargoTons }`.
    - `ResolvedWorld`: `{ asOf, datasetVersion, scenarioId, startYear, startMonthIndex, playerAirlineId, demandInput, airportsMeta, regionsMeta, bridgesMeta, airlinesMeta, previewBaseline, warnings }`.
  - **Explicit `CampaignWorldDelta` schema (`src/engine/world/types.ts`):**
    - `RegionDelta`: `{ populationMul?, populationAdd?, gdpPerCapitaMul?, gdpPerCapitaAdd?, tourismAppealMul?, tourismAppealAdd?, businessIndexMul?, businessIndexAdd? }` (`populationMul`, `gdpPerCapitaMul` in `[0.01, 1000]`; `tourismAppealMul`, `businessIndexMul` in `[0, 100]`; `tourismAppealAdd`, `businessIndexAdd` in `[-1, 1]`; `populationAdd`, `gdpPerCapitaAdd` finite).
    - `AirportDelta`: `{ maxRunwayFt?, minConnectionMinutes?, transferFrictionMinutes?, activeOverride? }` (`maxRunwayFt` int `>= 1`, `minConnectionMinutes` int `>= 1`, `transferFrictionMinutes` finite `>= 0`, `activeOverride` boolean).
    - `GroundBridgeDelta`: `{ travelMinutes?, transitCost?, accessType? }` (`travelMinutes` finite `>= 1`, `transitCost` finite `>= 0`, `accessType` `'urban' | 'metro' | 'regional' | 'rail'`).
    - `AffinityDelta`: `{ affinityMultiplierMul?, railCompetitionFactor?, oneWayShareOverride? }` (`affinityMultiplierMul` in `[0.01, 1000]`; `railCompetitionFactor`, `oneWayShareOverride` in `[0, 1]`).
    - `TimedWorldModifier`: `{ id, targetType, targetId, field, op, value, expiresTurn }` where `expiresTurn` is a 0-based non-negative safe integer and `(targetType, field, op, value)` obeys the modifier matrix below.
    - `CampaignWorldDelta`: `{ regions: Readonly<Record<string, RegionDelta>>, airports: Readonly<Record<string, AirportDelta>>, bridges: Readonly<Record<string, GroundBridgeDelta>>, affinities: Readonly<Record<string, AffinityDelta>>, modifiers: readonly TimedWorldModifier[] }`.
  - **0-based turn calendar (`src/engine/world/calendar.ts`):**
    - Standardize all simulation, persistence, world-resolution, and UI turn numbers on **0-based `turn`** (`turn = 0` is `startYear / startMonthIndex`, e.g., `Dec 2026`; `turn = 1` is `Jan 2027`; `turn = 12` is `Dec 2027`), matching `SimulationState.turn` and v1 saves.
    - `normalizeTurn(turn)`: `Number.isFinite(turn) ? Math.max(0, Math.floor(turn)) : 0`.
    - `computeSeasonalFactor(baselineFactor, lat, monthIndex)` ported unchanged in math from `src/data/worldSnapshot.ts`.
    - `formatTurnLabel(startYear, startMonthIndex, turn)`: `totalMonths = startYear * 12 + startMonthIndex + normalizeTurn(turn)`, returning `'Mon YYYY'`.
  - **Exact `(targetType, field, op, value)` matrices (`src/engine/world/resolve.ts` & `src/data/codecs.ts`):**
    - **Timeline events (`world/timeline.json`):**

      | `targetType` | `targetId` format                | `field`                                        | Allowed `op` | `value` domain                        |
      | ------------ | -------------------------------- | ---------------------------------------------- | ------------ | ------------------------------------- |
      | `region`     | `ENTITY_ID`                      | `population`, `gdpPerCapita`                   | `mul`, `add` | finite `number` (`> 0` for `mul`)     |
      | `region`     | `ENTITY_ID`                      | `tourismAppeal`, `businessIndex`               | `mul`, `add` | finite `number` (`>= 0` for `mul`)    |
      | `airport`    | `ENTITY_ID`                      | `maxRunwayFt`                                  | `floor`      | finite integer `>= 1`                 |
      | `airport`    | `ENTITY_ID`                      | `minConnectionMinutes`                         | `ceil`       | finite integer `>= 1`                 |
      | `airport`    | `ENTITY_ID`                      | `transferFrictionMinutes`                      | `ceil`       | finite `number >= 0`                  |
      | `airport`    | `ENTITY_ID`                      | `active`                                       | `lifecycle`  | `boolean`                             |
      | `bridge`     | `regionId\|airportId`            | `travelMinutes`                                | `ceil`       | finite `number >= 1`                  |
      | `bridge`     | `regionId\|airportId`            | `transitCost`                                  | `ceil`       | finite `number >= 0`                  |
      | `affinity`   | `regionAId\|regionBId` (`A < B`) | `affinityMultiplier`                           | `mul`        | finite `number > 0`                   |
      | `affinity`   | `regionAId\|regionBId` (`A < B`) | `railCompetitionFactor`, `oneWayShareOverride` | `set`        | finite `number` in `[0, 1]` or `null` |

    - **Timed modifiers (`campaignDelta.modifiers`):**

      | `targetType` | `targetId` format                | `field`                                                        | Allowed `op` | `value` domain                                                    |
      | ------------ | -------------------------------- | -------------------------------------------------------------- | ------------ | ----------------------------------------------------------------- |
      | `region`     | `ENTITY_ID`                      | `population`, `gdpPerCapita`                                   | `mul`, `add` | finite `number` (`[0.01, 1000]` for `mul`)                        |
      | `region`     | `ENTITY_ID`                      | `tourismAppeal`, `businessIndex`                               | `mul`, `add` | finite `number` (`[0, 100]` for `mul`, `[-1, 1]` for `add`)       |
      | `country`    | `COUNTRY_CODE` (`/^[A-Z]{2}$/`)  | `population`, `gdpPerCapita`, `tourismAppeal`, `businessIndex` | `mul`, `add` | same as `region` (applies to every region matching `countryCode`) |
      | `airport`    | `ENTITY_ID`                      | `minConnectionMinutes`, `transferFrictionMinutes`              | `mul`, `add` | finite `number` (`[0.01, 1000]` for `mul`)                        |
      | `bridge`     | `regionId\|airportId`            | `travelMinutes`, `transitCost`                                 | `mul`, `add` | finite `number` (`[0.01, 1000]` for `mul`)                        |
      | `affinity`   | `regionAId\|regionBId` (`A < B`) | `affinityMultiplier`                                           | `mul`        | finite `number` in `[0.01, 1000]`                                 |

  - **Non-overriding resolution (`resolveEffectiveWorld(worldSeed, scenarioSeed, campaignDelta, turn): ResolvedWorld`):**
    - Compute `normalizedTurn = normalizeTurn(turn)`, `totalMonths = scenarioSeed.startYear * 12 + scenarioSeed.startMonthIndex + normalizedTurn`, `currentYear = Math.floor(totalMonths / 12)`, `currentMonthIndex = ((totalMonths % 12) + 12) % 12`.
    - Select all `worldSeed.timeline` rows with `(year < currentYear) || (year === currentYear && monthIndex <= currentMonthIndex)`, ordered by `(year ASC, monthIndex ASC, compareUtf16(id))`.
    - Select all `campaignDelta.modifiers` with `expiresTurn >= normalizedTurn`, ordered by `compareUtf16(id)`. For each target/field, aggregate `modMul = product(mul values, default 1)` and `modAdd = sum(add values, default 0)`.
    - **Region economics/demographics:** `effective = base * histMul * campaignMul * modMul + histAdd + campaignAdd + modAdd`, clamping `population = Math.max(1, Math.round(...))`, `gdpPerCapita = Math.max(1, ...)`, `tourismAppeal` in `[0, 1]`, `businessIndex` in `[0, 1]`. Compute `seasonalityFactor = computeSeasonalFactor(region.seasonalityBase, region.lat, currentMonthIndex)` non-cumulatively.
    - **Shared airport infrastructure:**
      - `maxRunwayFt` (written to `airportsMeta[id].maxRunwayFt`): `Math.max` high-water mark across non-null `{ seed.maxRunwayFt, timeline 'floor' values, campaign.maxRunwayFt }` (remains `null` only if all three are absent/null).
      - `minConnectionMinutes`: `structural = Math.min(seed.minConnectionMinutes, ...timeline 'ceil' values, campaign.minConnectionMinutes ?? Infinity)`, then `effective = Math.max(1, Math.round(structural * modMul + modAdd))` (temporary disruptions stack cleanly after permanent upgrades).
      - `transferFrictionMinutes`: `structural = Math.min(seed.transferFrictionMinutes, ...timeline 'ceil' values, campaign.transferFrictionMinutes ?? Infinity)`, then `effective = Math.max(0, structural * modMul + modAdd)`.
    - **Airport lifecycle (`active`):** priority is `campaign.activeOverride` > latest timeline `'lifecycle'` value > `airport.active`. `openedYear` and `closedYear` are descriptive metadata in Step 1 and do **not** implicitly toggle `active`.
    - **Ground bridges (`regionId|airportId`):**
      - `travelMinutes`: `structural = Math.min(seed.travelMinutes, ...timeline 'ceil' values, campaign.travelMinutes ?? Infinity)`, then `effective = Math.max(1, structural * modMul + modAdd)`.
      - `transitCost`: `structural = Math.min(seed.transitCost, ...timeline 'ceil' values, campaign.transitCost ?? Infinity)`, then `effective = Math.max(0, structural * modMul + modAdd)`.
      - `accessType` (written to `bridgesMeta[key].accessType`): `campaign.accessType ?? seed.accessType`.
    - **Corridor affinities (`regionAId|regionBId`, `compareUtf16(a, b) < 0`):**
      - `affinityMultiplier = Math.max(0.05, seed.affinityMultiplier * histMul * campaignMul * modMul)`.
      - `railCompetitionFactor` and `oneWayShareOverride`: if `campaign.<field> !== undefined`, use it (preserving explicit `0`); else if any timeline `'set'` event fired, use the latest `'set'` value (`number | null`, omitting the optional property on `RegionAffinity` when `null`); else use `seed.<field>` (omitting when `null`).
    - **Orphan-delta resilience:** If `campaignDelta` contains region, airport, bridge, affinity, or timed-modifier target keys absent from `worldSeed` (or a `country` modifier matching zero regions), ignore them without throwing and append a calm diagnostic string to `resolved.warnings`.
    - Returns a fresh, immutable `ResolvedWorld` without mutating inputs.

- **R5 (`SimulationState` Ownership & Persistence v2 Migration — `src/engine/`, `src/persistence/`):**
  - Extend `SimulationState` (`src/engine/state.ts`) to own `{ seed, rngState, turn, datasetVersion, scenarioId, worldDelta }`.
  - Update `createInitialState(seed, options?)` (`CreateInitialStateOptions = { datasetVersion?: string; scenarioId?: string; worldDelta?: CampaignWorldDelta }`) to default `datasetVersion` to `DEFAULT_DATASET_VERSION`, `scenarioId` to `DEFAULT_SCENARIO_ID`, and `worldDelta` to `createEmptyWorldDelta()` (keeping `turn: 0`).
  - Update `advanceTurn(state)` (`src/engine/turn.ts`) to preserve `datasetVersion`, `scenarioId`, and `worldDelta`, pruning expired `TimedWorldModifier` entries with `expiresTurn < nextTurn` (immutable copy, never mutating input `state`).
  - Bump `CURRENT_SCHEMA_VERSION` from `1` to `2` in `src/persistence/schema.ts`:
    - Add `MAX_DELTA_ENTRIES_PER_MAP = 10_000`, `MAX_TIMED_MODIFIERS = 256`, and strict `campaignWorldDeltaSchema` (`z.strictObject` on `CampaignWorldDelta`, each per-entity delta, and `TimedWorldModifier`; rejecting unknown keys, `NaN`/`Infinity`, forbidden prototype keys, invalid ID/composite-key formats, non-canonical affinity keys, invalid `(targetType, field, op, value)` combinations, and map/modifier counts exceeding limits).
    - Implement lossless `v1 -> v2` migration in `src/persistence/migrations.ts`: validate incoming `schemaVersion: 1` envelopes against a strict `saveEnvelopeV1Schema` (`z.strictObject({ schemaVersion: z.literal(1), state: simulationStateV1Schema })`, rejecting unknown or pre-existing v2 keys on v1 payloads) and upgrade by attaching `{ datasetVersion: DEFAULT_DATASET_VERSION, scenarioId: DEFAULT_SCENARIO_ID, worldDelta: createEmptyWorldDelta() }`.

- **R6 (Renderer Decoupling, Persistence Wiring & Async App Bootstrap — `src/renderer/`, `src/ui/`):**
  - Refactor `src/renderer/types.ts` and `src/renderer/viewModel.ts` to consume `ResolvedWorld` and display-metadata types from `@/engine` (zero `@/data` imports) and merge `world.warnings` into `GlobeViewModel.warnings`.
  - Update `src/ui/formatters.ts` to import `formatTurnLabel` from `@/engine`, `src/ui/{TopBar,BottomDock,OverlaysRail}.tsx` to import display-metadata types from `@/engine`, `src/ui/AttributionPopover.tsx` to accept `attributions: readonly AttributionEntry[]` (rendering a calm empty message when empty), and `src/ui/StatusBanner.tsx` to accept optional `retryTestId?: string` (defaulting to `'btn-retry-viewport'`).
  - Delete `src/data/worldSnapshot.ts` and `src/data/attribution.ts` after all UI and renderer consumers are migrated.
  - Update `src/ui/App.tsx`:
    - Expose test seams on `AppProps`: `{ buildStamp?, loadDataset?, storage?, initialSeed?, turnResolver?, loadWebGLGlobe?, loadCanvas2DGlobe? }` (default `loadDataset` invokes `fetchWorldDataset({ baseUrl: import.meta.env.BASE_URL, signal })`; default `initialSeed` is `DEFAULT_INITIAL_SEED = 202612`).
    - Guard async dataset loads with a monotonic `loadGeneration` counter and `AbortController` so unmounts or Retry clicks cancel/ignore stale in-flight responses.
    - Render the outer shell (`<header>` containing `<h1>AirlineManager</h1>`, `<main>`, and exclusive `<footer>` containing `{buildStamp()}`) across all three states (`loading`, `error`, `ready`) so `e2e/smoke.spec.ts` invariants never race with async JSON fetches:
      - `loading`: compact shell `<header>` with `<h1>AirlineManager</h1>` (no KPI cards / `Next Turn`), `<main>` centered `data-testid="world-loading"` (`role="status"`) displaying `"Loading world data..."`.
      - `error`: compact shell `<header>` with `<h1>AirlineManager</h1>`, `<StatusBanner message="Unable to load world data. Please try again." tone="error" retryTestId="btn-retry-world-load" onRetry={handleRetryWorldLoad} />` above `<main>` (single retry button), and calm non-interactive `<main>` message `"World data is currently unavailable."`.
      - `ready`: full `<TopBar>`, optional `<StatusBanner>`, `<GlobeViewport>`, `<OverlaysRail>`, `<InspectorDrawer>`, `<BottomDock attributions={dataset.manifest.attributions} ... />`, and `<footer>`.
    - Persistence lifecycle on `ready`:
      - Call `loadSave(props.storage)` once after dataset load.
      - If valid save matches `dataset.scenarioSeed.id`: resume `savedState`, and if `savedState.datasetVersion !== dataset.manifest.datasetVersion`, show a calm dismissible `warning` banner (`DATASET_VERSION_MISMATCH_MESSAGE`).
      - If valid save targets a different `scenarioId`: start fresh via `createInitialState` and show a calm dismissible `warning` notice (`SCENARIO_MISMATCH_MESSAGE`).
      - If `loadSave` fails (unavailable storage / corrupt save): start fresh and show `result.message` as a calm dismissible `warning` banner.
      - On `Next Turn`: compute `nextState = advanceTurn(state)`, resolve `resolveEffectiveWorld(worldSeed, scenarioSeed, nextState.worldDelta, nextState.turn)` -> `resolveDemandTurn(resolved.demandInput)`, commit `nextState` on success, and persist via `saveGame(nextState, props.storage)` (surfacing any save failure as a calm dismissible `warning` banner without reverting the turn).
    - Banner precedence (highest first): `worldLoadError` (`error`, `btn-retry-world-load`) > `turnError` (`error`, dismissible) > `viewportBanner` (`error` or `warning`, `btn-retry-viewport`, dismissible) > `persistenceNotice` (`warning`, dismissible).

- **R7 (Static Data Integrity & Size Gate + E2E Verification — `scripts/check-bundle-size.mjs`, `e2e/`):**
  - Extend `scripts/check-bundle-size.mjs` with a third independent gate alongside Entry Shell (`<= 150 KiB` gzipped) and Lazy Renderer Chunks (`<= 260 KiB` gzipped):
    - **Static Data Assets Gate:** Verify `dist/data/manifest.json` exists, parses as JSON, has `schemaVersion === 1`, non-empty `worldFiles` (all 5 required keys) and `scenarios` (containing `defaultScenarioId`, each with all 5 required keys); validate every relative path with a dedicated strict relative-path validator (rejecting empty strings, leading `/`, `./`, `..`, backslashes, URI schemes, or escapes outside `dist/data/`—do **not** reuse `resolveDistAssetPath`); verify every referenced file exists and parses as JSON; sum gzipped bytes across all `.json` files under `dist/data/` and enforce `<= 64 KiB` (`65_536` B) gzipped for Step 1.
  - Update `e2e/landing.spec.ts` and `e2e/globe.spec.ts` to verify:
    - All static JSON tables load from `location.origin + '/AirlineManager/data/...'` with `0` external requests and `0` console/page/HTTP errors.
    - Simulated manifest load failure (`page.route('**/data/manifest.json', ...)` returning HTTP 500 or aborting) renders `<h1>AirlineManager</h1>`, exclusive `<footer>` build stamp, calm error copy, and `data-testid="btn-retry-world-load"`, and recovers cleanly to the live HUD when clicking retry after unrouting (tolerating only the intentionally injected failure before retry, and asserting zero unexpected console/page/HTTP errors after recovery).

## User-Facing Behavior & Copy

- Calm US English (`en-US`) copy with zero stack traces, raw Zod paths, or internal file names:
  - Loading viewport status: `"Loading world data..."`.
  - Error viewport placeholder: `"World data is currently unavailable."`.
  - Dataset fetch/parse failure banner: `"Unable to load world data. Please try again."` with action button `"Retry"`.
  - Persisted save dataset-version mismatch notice (dismissible): `"This save was created with a different world dataset version. Continuing with the current map data."`.
  - Persisted save scenario mismatch notice (dismissible): `"This save was created for a different scenario. Starting a fresh campaign with the current map data."`.
  - Empty attribution popover fallback: `"No dataset attributions are currently loaded."`.
- `<h1>AirlineManager</h1>` and the exclusive `<footer>` build stamp (`Build vX.Y.Z · <sha>`) remain rendered across loading, error, and live HUD states.

## Acceptance Criteria

- [ ] **AC1 (Layer Decoupling & Strict Boundaries):** `src/engine/demand/` is untouched; `src/data/worldSnapshot.ts` and `src/data/attribution.ts` are deleted; ESLint forbids `@/data/*` inside `src/engine/**`, `src/persistence/**`, and `src/renderer/**`, enforces `globals: {}` on `src/engine/**` and pure `src/data/{tabular,codecs,parseDataset}.ts`, restricts `src/data/fetchDataset.ts` to `fetch`/`Response`/`AbortSignal`, and enforces zero type assertions and zero source comments; `tsconfig.test.json` isolates `@tests/*` and Node test types from `src/`; `vitest.config.ts` enforces `>= 90%` per-file lines/branches on `src/engine/**`, `src/renderer/math/**`, `src/renderer/viewModel.ts`, and `src/data/{tabular,codecs,parseDataset,fetchDataset}.ts`.
- [ ] **AC2 (Tabular Codec Round-Trip & Adversarial Rejection):** `encodeTable` / `decodeTable` and `encodeWorldSeed` / `decodeWorldSeed` / `encodeScenarioSeed` / `decodeScenarioSeed` round-trip losslessly, decode identically when `columns` are reordered, and return `{ ok: false }` with calm messages on wrong `schemaVersion`, wrong `table`, missing/duplicate/extra/prototype-polluting columns, ragged rows, invalid hex colors, invalid IDs, duplicate PKs, invalid timeline ops/fields, `closedYear < openedYear`, `startYear < baseYear`, or dangling foreign keys.
- [ ] **AC3 (Parity & Golden Invariants Against Retired Prototype):** Loading `public/data/**` via `parseWorldDataset` and running `resolveEffectiveWorld(..., EMPTY_WORLD_DELTA, turn)` -> `resolveDemandTurn` at 0-based turns `0`, `5`, and `11` achieves canonical entity/field equivalence of `DemandEngineInput` (after normalizing array order and unordered affinity pairs) and bit-for-bit identical `DemandSnapshot` outputs against `advanceWorldMonth(WORLD_SNAPSHOT, turn + 1)` (legacy turns `1`, `6`, and `12`), then transitions to golden invariant assertions once `src/data/worldSnapshot.ts` is deleted.
- [ ] **AC4 (Non-Overriding Living-World Merge Algebra & 0-Based Calendar):** Unit tests verify 0-based `formatTurnLabel` and `resolveEffectiveWorld` (including non-finite/negative turn clamping), economic/demographic timeline + campaign + timed-modifier stacking, `Math.max` / `Math.min` high-water marks on `airportsMeta[id].maxRunwayFt` and airport/bridge friction (with timed disruptions stacking after permanent upgrades), `campaign.activeOverride` > timeline `'lifecycle'` > `airport.active` (with `openedYear`/`closedYear` purely descriptive), canonical affinity overrides preserving explicit `0`, country-scoped timed modifiers with expiry, and orphan-delta diagnostic warnings flowing into `ResolvedWorld.warnings` and `GlobeViewModel.warnings`.
- [ ] **AC5 (Persistence v2 & Lossless v1 Upgrade):** `SimulationState` owns `datasetVersion`, `scenarioId`, and `worldDelta` (0-based `turn`); `CURRENT_SCHEMA_VERSION === 2`; strict `v1 -> v2` migration upgrades valid v1 saves losslessly with fresh empty `worldDelta` while rejecting malformed/extra-key v1 payloads; `advanceTurn` preserves world ownership and prunes modifiers with `expiresTurn < nextTurn`; adversarial persistence tests reject unknown keys, forbidden prototype keys, non-canonical affinity keys, invalid delta ops, oversized maps/modifier lists, and non-finite numbers.
- [ ] **AC6 (Async HUD Bootstrap, Persistence Wiring, Resilience & Smoke Continuity):** SolidJS + Playwright tests verify live HUD hydrates from `/AirlineManager/data/manifest.json`, loads/saves via `@/persistence`, preserves `<h1>AirlineManager</h1>` and exclusive `<footer>` build stamp across loading/error/live states, cancels stale in-flight fetches on retry/unmount, recovers cleanly via `btn-retry-world-load`, surfaces calm dismissible dataset/scenario mismatch notices, and passes with zero external requests and zero unexpected console/page/HTTP errors.
- [ ] **AC7 (Three-Gate Bundle & Data Integrity Check):** `pnpm run check:size` enforces Entry Shell (`<= 150 KiB` gzipped), Lazy Renderer Chunks (`<= 260 KiB` gzipped), and Static Data Assets (`dist/data/manifest.json` schema + strict relative-path refs valid + all referenced JSON parseable + `<= 64 KiB` gzipped); full `pnpm run verify` exits `0`.

## Verification Plan

- Unit & Property Tests: Vitest `node` suites (`tests/engine/world/`, `tests/persistence/`, `tests/data/`, `tests/renderer/math/`, `tests/renderer/viewModel.test.ts`) at `>= 90%` per-file lines/branches; Vitest `jsdom` suites (`tests/renderer/{runtime,shared,globe,fallback}/`, `tests/ui/`).
- E2E & Build Gates: `pnpm run verify` (`lint`, `format:check`, `typecheck`, `test`, `build`, `check:size`, `test:e2e`).
