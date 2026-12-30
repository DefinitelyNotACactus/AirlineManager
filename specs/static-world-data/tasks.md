# Tasks: Static Tabular World Data, Codec Layer & Living-World Delta Seam

Status values: `pending` | `in_progress` | `split` | `done`

## T1: Engine World Domain Contracts & Non-Overriding `resolveEffectiveWorld`

- **Status:** `done`
- **Scope:** `src/engine/world/`, `src/engine/index.ts`, `tests/engine/world/`.
- **Covers:** R1, R4, AC4
- **Done When:** `src/engine/world/{types,calendar,resolve}.ts` (exported directly from `src/engine/index.ts`, with no `src/engine/world/index.ts` barrel) define all immutable world/scenario/timeline/delta/display-metadata/`ResolvedWorld` types and constants (`DEFAULT_DATASET_VERSION`, `DEFAULT_SCENARIO_ID`, `ENTITY_ID_PATTERN`, `COUNTRY_CODE_PATTERN`, `COMPOSITE_KEY_PATTERN`, `FORBIDDEN_RECORD_KEYS`, `createEmptyWorldDelta`, deeply frozen `EMPTY_WORLD_DELTA`), port `computeSeasonalFactor` and 0-based `formatTurnLabel`/`normalizeTurn` into `calendar.ts`, and implement `resolveEffectiveWorld` in `resolve.ts` (chronological timeline folding per R4 matrix, economic multiplicative/additive stacking, airport `maxRunwayFt` `Math.max` high-water mark on `airportsMeta`, airport/bridge friction `Math.min` high-water marks with timed disruptions stacking after permanent upgrades, airport lifecycle override priority with `openedYear`/`closedYear` descriptive only, resolved `bridgesMeta[key].accessType`, canonical affinity overrides preserving `0`, country-scoped timed modifiers with 0-based expiry, and orphan-delta warning handling); unit tests achieve `>= 90%` per-file lines/branches and `pnpm run verify:fast` passes.
- **Handoff:** Implemented `src/engine/world/{types,calendar,resolve}.ts` and re-exported directly from `src/engine/index.ts` (constants `DEFAULT_DATASET_VERSION`, `DEFAULT_SCENARIO_ID`, `ENTITY_ID_PATTERN`, `COUNTRY_CODE_PATTERN`, `COMPOSITE_KEY_PATTERN`, `FORBIDDEN_RECORD_KEYS`, `EMPTY_WORLD_DELTA`, `createEmptyWorldDelta`; helpers `normalizeTurn`, `computeSeasonalFactor`, `formatTurnLabel`, `resolveEffectiveWorld`; full seed/delta/display/`ResolvedWorld` types). Verifier (Gemini Neon) converged with `0 BLOCKERS` after adding edge-case tests in `tests/engine/world/{calendar,resolve}.test.ts` (16/16 passing, 96–100% branch coverage).

## T2: `SimulationState` World Ownership & Persistence v2 Migration

- **Status:** `done`
- **Scope:** `src/engine/state.ts`, `src/engine/turn.ts`, `src/engine/index.ts`, `src/persistence/schema.ts`, `src/persistence/migrations.ts`, `src/persistence/storage.ts`, `src/persistence/index.ts`, `tests/engine/`, `tests/persistence/`.
- **Covers:** R5, AC5
- **Done When:** `SimulationState` owns `datasetVersion`, `scenarioId`, and `worldDelta` (keeping 0-based `turn: 0`); `createInitialState(seed, options?)` defaults to `DEFAULT_DATASET_VERSION`, `DEFAULT_SCENARIO_ID`, and `createEmptyWorldDelta()` while `advanceTurn` preserves them and immutably prunes `TimedWorldModifier` entries with `expiresTurn < nextTurn`; `src/persistence/schema.ts` bumps `CURRENT_SCHEMA_VERSION` to `2` with `MAX_DELTA_ENTRIES_PER_MAP`, `MAX_TIMED_MODIFIERS`, and strict `campaignWorldDeltaSchema`; `src/persistence/migrations.ts` validates incoming v1 payloads against strict `saveEnvelopeV1Schema` and upgrades them losslessly to v2; unit and adversarial persistence tests verify round-trip, v1 migration, modifier pruning, and malformed/oversized delta rejection at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff:** Extended `SimulationState` (`CreateInitialStateOptions`, `datasetVersion`, `scenarioId`, `worldDelta`) and `advanceTurn` (immutable pruning of `expiresTurn < nextTurn`) in `src/engine/{state,turn,index}.ts`; bumped `CURRENT_SCHEMA_VERSION = 2` with `MAX_DELTA_ENTRIES_PER_MAP`, `MAX_TIMED_MODIFIERS`, `campaignWorldDeltaSchema`, `simulationStateV1Schema`, `saveEnvelopeV1Schema`, and `migrateV1ToV2` in `src/persistence/{schema,migrations,index}.ts`. Verifier (Gemini Neon) converged with `0 BLOCKERS` after adding `__proto__`, null-prototype, and full 13-branch modifier matrix tests (100% engine coverage, all engine/persistence tests passing).

## T3a: Pure Tabular Codecs, Dataset Parser & Data ESLint/Vitest Gates

- **Status:** `done`
- **Scope:** `src/data/tabular.ts`, `src/data/codecs.ts`, `src/data/parseDataset.ts`, `eslint.config.mjs`, `vitest.config.ts`, `AGENTS.md`, `tests/data/`.
- **Covers:** R1, R3, AC1, AC2
- **Done When:** `src/data/tabular.ts` (`encodeTable`, `decodeTable` with reordered-column support and unknown/prototype-key rejection), `src/data/codecs.ts` (Zod schemas for all R2 tables/singletons, `#RRGGBB` <-> numeric hex conversion, PK uniqueness, `CABIN_RANK` ordering on `FlightEdge.cabins`, R4 timeline matrix validation, `closedYear >= openedYear`, cross-table referential integrity), and `src/data/parseDataset.ts` (`parseWorldDataset` enforcing `scenarioId` presence and `startYear >= baseYear`) are implemented with zero `as` casts; `eslint.config.mjs` allows value imports from `@/engine` in `src/data/` while enforcing `globals: {}` on `src/data/{tabular,codecs,parseDataset}.ts`; `vitest.config.ts` enforces `>= 90%` per-file lines/branches on `src/data/{tabular,codecs,parseDataset}.ts`; `AGENTS.md` reflects the updated `src/data/` contract; round-trip, reordered-column, and adversarial malformed-input tests pass with `pnpm run verify:fast` green.
- **Handoff:** Implemented `src/data/tabular.ts` (`TABULAR_SCHEMA_VERSION`, `TabularFile`, `DataResult`, `encodeTable`, `decodeTable`), `src/data/codecs.ts` (`DatasetManifest`, `RawDatasetFiles`, `LoadedWorldDataset`, `decodeManifest`, `decodeWorldSeed`, `decodeScenarioSeed`, `encodeWorldSeed`, `encodeScenarioSeed`), and `src/data/parseDataset.ts` (`parseWorldDataset`), plus updated `eslint.config.mjs`, `vitest.config.ts` (`>= 90%` per-file coverage), and `AGENTS.md`. Verifier (Gemini Neon) caught 2 Zod v4 non-plain/prototype-inheritance blockers in Round 1; fixed with `isPlainRecord` / `plainStrictObject` guards and `?`/`#` path rejection, converging with `0 BLOCKERS` in Round 2 (94.6–98.3% coverage, 37/37 files, 401/401 tests passing).

## T3b: Async Static Dataset Fetch Loader & `src/data/` Barrel

- **Status:** `done`
- **Scope:** `src/data/fetchDataset.ts`, `src/data/index.ts`, `eslint.config.mjs`, `vitest.config.ts`, `tests/data/`.
- **Covers:** R1, R3, AC1, AC2
- **Done When:** `src/data/fetchDataset.ts` implements `fetchWorldDataset({ baseUrl, scenarioId?, fetchFn?, signal? })` with trailing-slash `baseUrl` normalization, global-`fetch` availability checks, `Promise.all` parallel loading of world + scenario JSON files, and calm `DataResult` error handling across HTTP non-2xx, unknown `scenarioId`, abort/network rejections, and invalid JSON; `src/data/index.ts` re-exports the public `src/data/` API; `eslint.config.mjs` scopes `src/data/fetchDataset.ts` globals strictly to `fetch`, `Response`, and `AbortSignal` while forbidding DOM/storage/timers/Node globals; `vitest.config.ts` enforces `>= 90%` per-file lines/branches on `src/data/fetchDataset.ts`; unit tests pass with `pnpm run verify:fast` green.
- **Handoff:** Implemented `src/data/fetchDataset.ts` (`FetchLike`, `FetchWorldDatasetOptions`, `fetchWorldDataset` with `baseUrl` normalization, bare `fetchImpl` invocation, early/post-manifest/post-`Promise.all` `AbortSignal` checks, and calm `DataResult` error handling) and `src/data/index.ts` (re-exporting `tabular`, `codecs`, `parseDataset`, `fetchDataset` without legacy files), plus scoped `eslint.config.mjs` globals and `vitest.config.ts` `>= 90%` per-file coverage. Verifier (Gemini Neon) caught a missing post-`Promise.all` abort check in Round 1; fixed and converged with `0 BLOCKERS | 0 NITS` in Round 2 (98.5% lines / 98.07% branches, 38/38 files, 442/442 tests passing).

## T4: Static Tabular World & Default Scenario JSON Assets, `@tests/*` Config & Parity Proof

- **Status:** `pending`
- **Scope:** `public/data/`, `tsconfig.json`, `tsconfig.app.json`, `tsconfig.test.json`, `vitest.config.ts`, `eslint.config.mjs`, `tests/helpers/loadDiskDataset.ts`, `tests/data/worldDatasetParity.test.ts`.
- **Covers:** R1, R2, AC3
- **Done When:** All 11 static JSON files (`manifest.json`, `world/{regions,airports,bridges,affinities,timeline}.json`, `scenarios/default/{scenario,airlines,flight-edges,flight-cabins,brand-memories}.json`) are authored under `public/data/` sorted strictly via `compareUtf16` with normalized affinities, `Partial<EraConfig>`, initial `displayTier`/`landmassId`/`languageGroup`, and `attributions`; `tsconfig.test.json` (referenced from `tsconfig.json`, with `"composite": true`, `"references": [{ "path": "./tsconfig.app.json" }]`, `"include": ["tests", "src/globals.d.ts"]`, DOM/SolidJS options, `"types": ["node", "vite/client"]`, and `@tests/*`), `vitest.config.ts`, and `eslint.config.mjs` isolate `@tests/*` and Node test-helper globals cleanly without exposing `@types/node` to `src/`; `tests/helpers/loadDiskDataset.ts` loads and parses `public/data/**` via `parseWorldDataset`; `tests/data/worldDatasetParity.test.ts` proves canonical `DemandEngineInput` equivalence and bit-for-bit `DemandSnapshot` parity with `WORLD_SNAPSHOT` across 0-based turns `0`, `5`, and `11` (legacy turns `1`, `6`, `12`), and `pnpm run verify:fast` passes.

## T5: Decouple `src/renderer/` From `src/data/` & Lock ESLint Boundary

- **Status:** `pending`
- **Scope:** `src/renderer/`, `eslint.config.mjs`, `AGENTS.md`, `tests/renderer/`.
- **Covers:** R1, R6, AC1, AC4
- **Done When:** All `src/renderer/` source files and `tests/renderer/` consume display-metadata types and `ResolvedWorld` from `@/engine` (zero imports from `@/data` or `@/data/*`); `src/renderer/types.ts` retains transitional type re-exports of `AirlineDisplayMeta` and `PreviewKpiBaseline` (from `@/engine`) plus a transitional `WorldSnapshot` compatibility type (structurally accepting both `ResolvedWorld` and legacy `WORLD_SNAPSHOT` via `Pick<AirportDisplayMeta, 'id' | 'name' | 'city' | 'countryCode'>` / `Pick<RegionDisplayMeta, 'id' | 'name' | 'countryCode'>` and optional `warnings`) so out-of-scope `src/ui/` and `tests/ui/` continue typechecking until T6a/T6b; `buildGlobeViewModel` merges `world.warnings ?? []` into `GlobeViewModel.warnings`; all `tests/renderer/` files (including `tests/renderer/viewModel.test.ts` and every synthetic fixture) migrate completely off `WorldSnapshot` onto `ResolvedWorld` from `@/engine` and `@tests/helpers/loadDiskDataset` + `resolveEffectiveWorld` (leaving zero `WorldSnapshot` references under `tests/renderer/`); `eslint.config.mjs` enforces a hard `no-restricted-imports` ban on `@/data` and `@/data/*` across `src/renderer/**` and `AGENTS.md` documents it; renderer tests pass at `>= 90%` per-file coverage with `pnpm run verify:fast` green.

## T6a: Async App Bootstrap, Persistence Wiring & UI Migration

- **Status:** `pending`
- **Scope:** `src/ui/`, `tests/ui/`.
- **Covers:** R6, AC6
- **Done When:** `src/ui/formatters.ts` imports `formatTurnLabel` from `@/engine`, `src/ui/{TopBar,BottomDock,OverlaysRail}.tsx` import display-metadata types from `@/engine`, `src/ui/AttributionPopover.tsx` renders passed `attributions` with calm empty-state copy, `src/ui/StatusBanner.tsx` supports optional `retryTestId` (default `'btn-retry-viewport'`), and `src/ui/App.tsx` loads static JSON asynchronously via `fetchWorldDataset` with `AbortController`/generation cancellation, keeps `<h1>AirlineManager</h1>` and the exclusive `<footer>` build stamp rendered across `loading`, `error`, and `ready` states, wires `loadSave`/`saveGame` persistence with calm dismissible dataset/scenario mismatch notices and banner precedence, and advances 0-based `SimulationState` turns via `advanceTurn` + `resolveEffectiveWorld`; SolidJS tests in `tests/ui/` verify loading, retry recovery (`btn-retry-world-load`), cancellation, persistence resume/mismatch, and live `Next Turn` updates with `pnpm run verify:fast` green.

## T6b: Retire Legacy Inline Data, Tighten Renderer to `ResolvedWorld` & Golden Dataset Tests

- **Status:** `pending`
- **Scope:** `src/data/worldSnapshot.ts`, `src/data/attribution.ts`, `src/renderer/types.ts`, `src/renderer/viewModel.ts`, `tests/data/`.
- **Covers:** R1, R6, AC1, AC3
- **Done When:** `src/data/worldSnapshot.ts`, `src/data/attribution.ts`, and `tests/data/worldSnapshot.test.ts` are deleted; `src/renderer/types.ts` drops the transitional `WorldSnapshot`, `AirlineDisplayMeta`, and `PreviewKpiBaseline` exports and `src/renderer/viewModel.ts` accepts `ResolvedWorld` directly; `tests/data/worldDatasetParity.test.ts` transitions to golden invariant assertions on `public/data/**` entity counts, topology, and turn `0`/`5`/`11` `DemandSnapshot` totals; `pnpm run verify:fast` passes.

## T7: Three-Gate Bundle/Data Integrity Check & Playwright E2E Verification

- **Status:** `pending`
- **Scope:** `scripts/check-bundle-size.mjs`, `e2e/landing.spec.ts`, `e2e/globe.spec.ts`.
- **Covers:** R7, AC6, AC7
- **Done When:** `scripts/check-bundle-size.mjs` validates `dist/data/manifest.json` required fields, uses a dedicated strict relative-path validator (rejecting leading `/`, `./`, `..`, backslashes, URI schemes, and escapes outside `dist/data/`) to verify every referenced world/scenario file exists and parses as JSON, and enforces `MAX_DATA_ASSETS_GZIP_BYTES = 65_536` (`64 KiB` gzipped) alongside Entry Shell (`150 KiB`) and Lazy Renderer Chunks (`260 KiB`); `e2e/landing.spec.ts` and `e2e/globe.spec.ts` verify static JSON hydration from `/AirlineManager/data/` with `0` external requests and `0` console/page/HTTP errors, plus failed-manifest retry recovery via `btn-retry-world-load` preserving `<h1>AirlineManager</h1>` and the exclusive `<footer>` build stamp; full `pnpm run verify` exits `0`.
