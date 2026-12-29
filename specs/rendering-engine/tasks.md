# Tasks: 3D/2D Rendering Engine & Read-Only Globe HUD

Status values: `pending` | `in_progress` | `split` | `done`

## T1: Renderer Dependencies, ESLint/Vitest Boundaries & Two-Gate Bundle Budget

- **Status:** `done`
- **Scope:** `AGENTS.md`, `package.json`, `pnpm-lock.yaml`, `eslint.config.mjs`, `vitest.config.ts`, `scripts/check-bundle-size.mjs`.
- **Covers:** R1, AC1
- **Done When:** Pinned dependencies (`three@0.188.0`, `@types/three@0.188.0`, `world-atlas@2.0.2`, `topojson-client@3.1.0`, `@types/topojson-client`) are installed; `AGENTS.md` and `eslint.config.mjs` enforce all `src/renderer/`, `src/data/`, and `src/ui/` import and global-isolation rules (preserving `RELATIVE_IMPORT_PATTERN`, blocking browser/DOM/Node/timer globals in `src/data/**`, `src/renderer/math/**`, `src/renderer/types.ts`, and `src/renderer/viewModel.ts`, and blocking `src/data/` in `src/engine/` and `src/persistence/`); `vitest.config.ts` adds `src/renderer/math/**/*.ts` and `src/renderer/viewModel.ts` to `>= 90%` per-file coverage and configures a `renderer-dom` (`jsdom`) project for `tests/renderer/{runtime,shared,globe,fallback}/**/*.test.ts`; `scripts/check-bundle-size.mjs` replaces the legacy `500 KiB` uncompressed cap with the two-gate Entry Shell (`<= 150 KiB` gzipped) and Lazy Renderer Chunks (`<= 260 KiB` gzipped) check stripping `/AirlineManager/` from `dist/index.html`; and `pnpm run verify:fast` passes.
- **Handoff Notes:** Installed `three@0.188.0`, `@types/three@0.188.0`, `world-atlas@2.0.2`, `topojson-client@3.1.0`, `@types/topojson-client@3.1.5`. Enforced `src/data/` and `src/renderer/` sub-layer ESLint import/global isolation (`0` globals on pure modules), added `renderer-dom` (`jsdom`) Vitest project + `>= 90%` per-file coverage thresholds on `src/renderer/math/**` and `src/renderer/viewModel.ts`, and evolved `scripts/check-bundle-size.mjs` to two gzipped gates (Entry Shell `<= 150 KiB`, Lazy Chunks `<= 260 KiB`).

## T2: Engine-Agnostic Renderer Contracts & Pure Spherical/Camera/Picking Math

- **Status:** `done`
- **Scope:** `src/renderer/types.ts`, `src/renderer/math/`, `tests/renderer/math/`.
- **Covers:** R2, R3, AC2
- **Done When:** `src/renderer/types.ts` defines all engine-agnostic renderer, ViewModel, filter, camera preset, and `GlobeView` contracts with zero `three` or DOM imports; `src/renderer/math/` implements `SphereGeometry`-aligned `spherical.ts`, antipodal/coincident-safe slerp arc math (`1.0065 R -> 1.0900 R`), `cameraMath.ts` (bounds, exponential damping in `deg/s`, fly-to, `reducedMotion`, `'perspective'` and `'orthographic'` projections with sphere-horizon occlusion), `picking.ts` (23-segment 2D route distance, mouse/touch radii, `airport > route > screenDistPx > compareUtf16` tie-break), and `colors.ts`; unit/property tests pass with `>= 90%` per-file coverage and `pnpm run verify:fast` green.
- **Handoff Notes:** Added engine-agnostic contracts and monotonic layer/camera constants in `src/renderer/types.ts`, plus pure math modules `spherical.ts`, `cameraMath.ts`, `picking.ts`, and `colors.ts` (97–100% per-file coverage, 30+ tests including Verifier adversarial tests). Note for T3: `computeArcFrame(a, b)` uses `normalize(a x b)` matching the T6 shader, so opposite-direction edges (`B -> A`) negate `n` relative to `A -> B`; scale undirected `laneRank` by direction sign (`compareUtf16(origin, dest) <= 0 ? 1 : -1`) so opposite-direction routes fan apart cleanly.

## T3: Pure `DemandSnapshot` ViewModel Adapter & Curated `2026-12` World Snapshot

- **Status:** `done`
- **Scope:** `src/renderer/viewModel.ts`, `src/renderer/math/picking.ts`, `src/data/`, `tests/renderer/viewModel.test.ts`, `tests/data/`.
- **Covers:** R3, R6, R8, AC3
- **Done When:** `src/renderer/viewModel.ts` implements `buildGlobeViewModel` (canonical `compareUtf16` sorting, bidirectional airport throughput, pure airside hubs, N:1 `flightCabins` grouping with `cabinMask` and `CabinSliceVM`, parallel `laneRank` fanning, undirected top-25 OD chord aggregation, coincident-endpoint warning suppression, and player live KPIs) at `>= 90%` per-file coverage; `src/data/` delivers curated `2026-12` `worldSnapshot.ts` (multi-airport catchments, pure airside hub, all 4 cabins, `LAX <-> HND` and `SYD <-> LAX` antimeridian corridors, 6 fictional airlines, non-cumulative `advanceWorldMonth`) and `attribution.ts`; permutation-invariance tests, 12-turn `resolveDemandTurn` validation, and the `< 16 ms` synthetic scale test (`120` regions, `250` airports, `2,000` edges) pass with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `src/renderer/viewModel.ts` (`buildGlobeViewModel`, `resolveRouteSlice`, `isRouteVisible`, `filterVisibleRoutes`, `getSelectedAirportOdChords`, `CABIN_BIT_MASK`, deterministic sorted float accumulation, opposite-direction `laneRank`), optimized `src/renderer/math/picking.ts` to scalar math (~2.4 ms under coverage, `< 16 ms` combined scale check), and added curated `2026-12` `src/data/worldSnapshot.ts` (23 regions, 31 airports incl. pure hub `DOH`, 6 airlines, 112 edges, `advanceWorldMonth`, `formatTurnLabel`) + `src/data/attribution.ts`.

## T4: Shared Lazy 3D Runtime (`RenderRuntime`, `RenderScheduler`, `ResourceRegistry`)

- **Status:** `done`
- **Scope:** `src/renderer/runtime/`, `tests/renderer/runtime/`.
- **Covers:** R4, AC4
- **Done When:** `src/renderer/runtime/` delivers concrete `three`-typed `types.ts` (zero `unknown` handles, zero `as` casts), idempotent LIFO `ResourceRegistry`, demand-driven `0 fps` idle `RenderScheduler` (`visibilitychange` guard), `QualityTier` detection, and `createRenderRuntime` (WebGL2 `getContext('webgl2')` pre-probe returning `{ ok: false, reason: 'webgl-unavailable' }` with zero `console.error`, single `WebGLRenderer` reuse with optional `rendererFactory` test seam, `SceneModule` attach/detach/pause, `webglcontextlost`/`restored`); Vitest `jsdom` tests verify zero-error unavailable probe, single context reuse, `0 fps` idle stop, and zero resource leaks with `pnpm run verify:fast` green.
- **Handoff Notes:** Added concrete `three`-typed `src/renderer/runtime/` (`types.ts`, `resourceRegistry.ts`, `qualityTier.ts`, `scheduler.ts`, `createRenderRuntime.ts`) with zero-error `getContext('webgl2')` pre-probe, per-scene scoped `RenderScheduler` isolation, single `WebGLRenderer` reuse with `rendererFactory` test seam, `ResizeObserver`+fallback, error-collecting LIFO disposal, and `webglcontextlost`/`restored` handling (22/22 `jsdom` tests passing).

## T5: Shared Border Decoder, `GlobeScene` Host & Base Earth Overlays

- **Status:** `done`
- **Scope:** `src/renderer/shared/`, `src/renderer/globe/types.ts`, `src/renderer/globe/layersConfig.ts`, `src/renderer/globe/overlayRegistry.ts`, `src/renderer/globe/globeScene.ts`, `src/renderer/globe/overlays/terrainOverlay.ts`, `src/renderer/globe/overlays/atmosphereOverlay.ts`, `src/renderer/globe/overlays/bordersOverlay.ts`, `tests/renderer/shared/`, `tests/renderer/globe/globeScene.test.ts`, `tests/renderer/globe/baseOverlays.test.ts`.
- **Covers:** R5, AC5
- **Done When:** `src/renderer/shared/worldBorders.ts` validates `world-atlas/countries-110m.json` with zero `as` casts and outputs antimeridian-safe 3D segments; `GlobeScene` implements `SceneModule` + `GlobeView` + `registerOverlay` with `< 6 px` click/drag detection, `'perspective'` `pickEntity`, and touch ghost-hover suppression; `TerrainOverlay` (behind `TerrainSource`), `AtmosphereOverlay`, and `BordersOverlay` mount/update/dispose cleanly; tests verify custom mock `GlobeOverlay` extensibility, zero antimeridian border streaks, and `pnpm run verify:fast` green.
- **Handoff Notes:** Added zero-`three`/zero-`as` `src/renderer/shared/worldBorders.ts` (`getWorldBorders`, `decodeBorderSegmentsFromTopology`), `src/renderer/globe/types.ts`, `layersConfig.ts`, open `overlayRegistry.ts`, `globeScene.ts` (`createGlobeScene` with `< 6 px` click/drag, `'perspective'` `pickEntity`, touch ghost-hover suppression, pinch/wheel zoom, idle `0 fps` settlement), and base overlays (`terrainOverlay` behind `TerrainSource`, `uMaxRim`-normalized `BackSide` Fresnel `atmosphereOverlay`, antimeridian-safe `bordersOverlay`; 19/19 tests passing).

## T6: GPU-Instanced Network Overlays (Airports, Routes, OD Chords, Catchments)

- **Status:** `done`
- **Scope:** `src/renderer/globe/overlays/airportsOverlay.ts`, `src/renderer/globe/overlays/routesOverlay.ts`, `src/renderer/globe/overlays/odDemandOverlay.ts`, `src/renderer/globe/overlays/catchmentsOverlay.ts`, `src/renderer/globe/globeScene.ts`, `tests/renderer/globe/dataOverlays.test.ts`.
- **Covers:** R5, AC5
- **Done When:** `AirportsOverlay` (`InstancedMesh` pins + selection/catchment halo at `1.0080 R`), `RoutesOverlay` (`InstancedBufferGeometry` camera-facing slerp ribbon shader using exact R2 antipodal-safe math and `1.0065 R -> 1.0900 R` band, `instanceCount` compaction, cabin-aware filtering, zero `uTime`/moving bubbles, `0`-route safe), `OdDemandOverlay`, and `CatchmentsOverlay` are registered in `GlobeScene`; unit tests verify buffer packing, `0`-route safety, cabin-filter updates, and `pnpm run verify:fast` passes.
- **Handoff Notes:** Added `airportsOverlay.ts` (2 `InstancedMesh` draw calls at `1.0080 R`), `routesOverlay.ts` (single `InstancedBufferGeometry`, `SEGMENTS = 48`, antipodal-safe R2 slerp shader with `#include <colorspace_fragment>`, zero `uTime`/bubbles, `instanceCount` compaction), `odDemandOverlay.ts` (`1.0055 R`, 32-segment `LineSegments`), and `catchmentsOverlay.ts` (`1.0040 R` `LineSegments`), all disposing replaced geometries on growth and registered in `globeScene.ts` in order `0..6` (25/25 globe tests passing).

## T7: Scoped Zero-`three` `Canvas2DGlobe` Fallback Renderer

- **Status:** `done`
- **Scope:** `src/renderer/fallback/`, `tests/renderer/fallback/`.
- **Covers:** R5, AC6
- **Done When:** `src/renderer/fallback/canvas2dGlobe.ts` (zero `three` imports) implements `GlobeView` (`engineKind: 'canvas2d'`) reusing `src/renderer/math/*` (`'orthographic'` projection + `pickEntity`), `src/renderer/shared/worldBorders.ts`, and `GlobeViewModel` with ocean sphere, coastlines, airport pins, flat low-profile slerp arcs, OD chords, catchment spokes, drag/zoom, picking, and demand-driven `0 fps` idle RAF stop; `jsdom` mocked-canvas tests verify `GlobeView` parity, picking, idle stop, clean disposal, and `pnpm run verify:fast` passes.
- **Handoff Notes:** Added zero-`three` `src/renderer/fallback/canvas2dGlobe.ts` (`createCanvas2DGlobe`) implementing full `GlobeView` parity (`engineKind: 'canvas2d'`, 7 descriptors `0..6`, `'orthographic'` projection + `pickEntity` sharing `measureViewportRect`, DPR-safe backing store, antimeridian-safe borders, cabin-filtered slerp arcs, OD chords, catchment spokes, idle `0 fps` RAF loop, graceful null-2D status message, error-collecting `dispose()`, 17/17 tests passing).

## T8: Three-Region Read-Only SolidJS HUD, Lazy `GlobeViewport` & UI Tests

- **Status:** `done`
- **Scope:** `src/renderer/globe/globeScene.ts`, `src/ui/`, `src/index.css`, `tests/ui/`.
- **Covers:** R7, AC1, AC7
- **Done When:** `src/ui/` replaces the "COMING SOON" screen with the three-region read-only Globe HUD (`TopBar` with `<h1>AirlineManager</h1>`, live `Revenue`/`Pax`/`Current Turn` + `data-preview="true"` baselines + `Next Turn`; dynamic `OverlaysRail`; `BottomDock` outside `<footer>` with 6 preview drawers + `AttributionPopover`; exclusive `getBuildStamp()` `<footer>` matching `e2e/smoke.spec.ts`; contextual `InspectorDrawer` with pure airside hub notice, per-cabin slices, `RegionAirlineSnapshot` rows, and hidden-by-filter notice; calm `StatusBanner`; LIFO `Escape`; and lazy `GlobeViewport` falling back cleanly from `GlobeScene` to `Canvas2DGlobe` with chunk-retry UI); SolidJS tests (`tests/ui/`) verify all HUD states, `{ ok: false }` turn preservation, and zero direct `three` imports, with `pnpm run verify:fast` (including two-gate `check:size`) green.
- **Handoff Notes:** Added `mountWebGLGlobe` in `src/renderer/globe/globeScene.ts` and built the three-region read-only SolidJS HUD (`App.tsx`, `TopBar.tsx`, `OverlaysRail.tsx`, `BottomDock.tsx`, `AttributionPopover.tsx`, `InspectorDrawer.tsx`, `StatusBanner.tsx`, `GlobeViewport.tsx`, `formatters.ts`, `hudCopy.ts`), preserving `<h1>AirlineManager</h1>` and exclusive `<footer>` build stamp. Verified 54/54 UI+globe tests; Entry Shell `44.89 KiB / 150 KiB`, Lazy Chunks `189.62 KiB / 260 KiB` gzipped.

## T9: Playwright E2E Verification & Full Pipeline Gate

- **Status:** `done`
- **Scope:** `playwright.config.ts`, `e2e/landing.spec.ts`, `e2e/globe.spec.ts`.
- **Covers:** R8, AC7, AC8
- **Done When:** `e2e/landing.spec.ts` verifies the live Globe HUD on desktop (`1280x800`) and mobile (`375x667`) with `<h1>AirlineManager</h1>`, anchored `BUILD_STAMP_PATTERN` exclusively inside `<footer>`, zero horizontal overflow, zero console/page/HTTP errors, and zero third-party requests; `e2e/globe.spec.ts` verifies live KPI updates on `Next Turn`, overlay toggles, preview drawer, attribution popover, LIFO `Escape`, forced no-WebGL `canvas2d` fallback with zero `console.error` and calm `StatusBanner`, and idle `0 fps` settlement; full `pnpm run verify` exits `0`.
- **Handoff Notes:** Updated `playwright.config.ts` (`testMatch: /(landing|globe)\.spec\.ts/`), updated `e2e/landing.spec.ts` for the live Globe HUD while preserving `<h1>AirlineManager</h1>` and exclusive `<footer>` `BUILD_STAMP_PATTERN`, and added `e2e/globe.spec.ts` covering desktop/mobile live HUD, `Next Turn`, preview tags, overlay toggles, preview drawer + attribution popover + LIFO `Escape`, forced no-WebGL `canvas2d` fallback with zero `console.error`, and idle `0 fps` settlement (`6/6` E2E tests passing).
